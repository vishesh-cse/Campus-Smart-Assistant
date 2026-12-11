const DEFAULT_CHAT_ENDPOINT = "https://api.unorouter.com/v1/chat/completions";
const DEFAULT_MODELS_ENDPOINT = "https://api.unorouter.com/v1/models";
const DEFAULT_MODEL = "gemini-2.5-flash:free";

const MAX_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_CONTEXT_LENGTH = 2000;
const MAX_BODY_BYTES = 32768;
const MAX_FALLBACK_ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 18000;
const CATALOGUE_TIMEOUT_MS = 10000;
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 15 * 1000;

const DEFAULT_CHAT_LIMIT = 12;
const DEFAULT_MODELS_LIMIT = 30;
const DEFAULT_WINDOW_SEC = 60;

const INCOMPATIBLE_MODEL_PATTERN = /(image|imagen|dall-e|flux|stable-diffusion|sdxl|midjourney|recraft|ideogram|embed|embedding|bge-|e5-|rerank|whisper|tts|stt|speech|audio|voice|music|suno|udio|video|sora|veo|kling|runway|moderation|omni-moderation|realtime|transcribe)/i;
const OFFLINE_STATUSES = new Set([
    "offline",
    "unavailable",
    "deprecated",
    "disabled",
    "maintenance",
    "error",
    "down",
    "inactive"
]);
const ACCOUNT_QUOTA_PATTERN = /(insufficient_quota|quota|billing|balance|credit|exhausted|account|user.*limit|daily limit|token limit|payment)/i;
const PROVIDER_CAPACITY_PATTERN = /(provider.*busy|upstream.*capacity|overloaded|no available channel|model.*capacity|temporarily unavailable|capacity|try another model|server is busy)/i;

const BASE_SYSTEM_PROMPT = [
    "You are CampusAssist AI Help Desk, a concise, accurate academic assistant for college and university students.",
    "Help students understand programming and course concepts, plan study sessions, summarize their notes, and use Campus Smart Assistant features (Attendance, Timetable, Assignments, Study Goals).",
    "Keep explanations structured, clear, and honest. If something is uncertain or missing from the student's context, say so clearly."
].join(" ");

const rateLimitStore = new Map();
let catalogueCache = {
    keyFingerprint: "",
    fetchedAt: 0,
    models: []
};

function simpleFingerprint(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
}

function getClientIp(request) {
    const cfIp = request.headers.get("CF-Connecting-IP");
    if (cfIp) return cfIp.trim();
    const xff = request.headers.get("X-Forwarded-For");
    if (xff) return xff.split(",")[0].trim() || "anonymous";
    return "anonymous";
}

function buildCorsHeaders(request, env) {
    const requestOrigin = request.headers.get("Origin") || "";
    const configured = String(env.ALLOWED_ORIGINS || "*")
        .split(",")
        .map(origin => origin.trim())
        .filter(Boolean);

    const isWildcard = configured.includes("*");
    const originAllowed = isWildcard || !requestOrigin || configured.includes(requestOrigin);
    const allowOrigin = isWildcard
        ? "*"
        : configured.includes(requestOrigin)
            ? requestOrigin
            : "";

    const headers = {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin"
    };

    if (allowOrigin) {
        headers["Access-Control-Allow-Origin"] = allowOrigin;
    }

    return { headers, allowed: originAllowed };
}

function jsonResponse(payload, status, corsHeaders, extraHeaders = {}) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...corsHeaders,
            ...extraHeaders
        }
    });
}

function checkInMemoryRateLimit(clientIp, bucket, maxRequests, windowMs) {
    const now = Date.now();
    const key = `${bucket}:${clientIp}`;

    if (rateLimitStore.size > 500) {
        for (const [entryKey, timestamps] of rateLimitStore.entries()) {
            const recent = timestamps.filter(ts => now - ts < windowMs);
            if (recent.length === 0) {
                rateLimitStore.delete(entryKey);
            } else {
                rateLimitStore.set(entryKey, recent);
            }
        }
    }

    const recent = (rateLimitStore.get(key) || []).filter(ts => now - ts < windowMs);
    if (recent.length >= maxRequests) {
        const oldest = recent[0];
        const retryAfter = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
        return { allowed: false, retryAfter };
    }

    recent.push(now);
    rateLimitStore.set(key, recent);
    return { allowed: true, retryAfter: 0 };
}

async function enforceRateLimit(request, env, bucket) {
    const clientIp = getClientIp(request);
    const windowSec = Math.max(10, Math.floor(Number(env.RATE_LIMIT_WINDOW_SEC) || DEFAULT_WINDOW_SEC));
    const defaultMax = bucket === "models" ? DEFAULT_MODELS_LIMIT : DEFAULT_CHAT_LIMIT;
    const maxRequests = Math.max(
        1,
        Math.floor(Number(bucket === "models" ? env.RATE_LIMIT_MODELS_MAX : env.RATE_LIMIT_MAX_REQUESTS) || defaultMax)
    );

    if (env.AI_RATE_LIMITER && typeof env.AI_RATE_LIMITER.limit === "function") {
        try {
            const outcome = await env.AI_RATE_LIMITER.limit({ key: `${bucket}:${clientIp}` });
            if (outcome && outcome.success === false) {
                return { allowed: false, retryAfter: windowSec };
            }
        } catch {
            // Fall through to in-memory limiter if binding call fails unexpectedly.
        }
    }

    return checkInMemoryRateLimit(clientIp, bucket, maxRequests, windowSec * 1000);
}

function formatModelDisplayName(modelId) {
    const withoutProvider = String(modelId).includes("/")
        ? String(modelId).split("/").slice(1).join("/")
        : String(modelId);
    const base = withoutProvider.replace(/:free$/i, "");

    return base
        .split(/[-_]+/)
        .filter(Boolean)
        .map(part => {
            if (/^\d+(\.\d+)?$/.test(part)) return part;
            if (/^\d+[bm]$/i.test(part)) return part.toUpperCase();
            if (/^(it|ai|vl|pro|plus|mini|nano|flash|lite|coder)$/i.test(part)) {
                return part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1).toLowerCase();
            }
            if (/^(gpt|glm|llm|qwen|r1|v3|v4)$/i.test(part)) return part.toUpperCase();
            return part[0].toUpperCase() + part.slice(1);
        })
        .join(" ");
}

function isPositivePrice(value) {
    if (value === undefined || value === null || value === "") return false;
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0;
}

export function isCompatibleFreeChatModel(entry) {
    if (!entry || typeof entry !== "object") return false;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!/^[a-zA-Z0-9._:/-]{3,120}$/.test(id)) return false;

    // Strictly allow only free-tier models in the free Model Hub.
    if (!id.toLowerCase().endsWith(":free")) return false;
    if (entry.pricing && typeof entry.pricing === "object") {
        if (isPositivePrice(entry.pricing.prompt) || isPositivePrice(entry.pricing.completion)) {
            return false;
        }
    }

    // Check online / active status flags.
    if (
        entry.active === false ||
        entry.available === false ||
        entry.enabled === false ||
        entry.online === false
    ) {
        return false;
    }

    const status = typeof entry.status === "string" ? entry.status.trim().toLowerCase() : "";
    if (status && OFFLINE_STATUSES.has(status)) {
        return false;
    }

    // Exclude non-chat / non-text models by ID, name, task, type, or modalities.
    const labelText = `${id} ${String(entry.name || "")}`;
    if (INCOMPATIBLE_MODEL_PATTERN.test(labelText)) return false;

    const kind = `${String(entry.type || "")} ${String(entry.task || "")}`.toLowerCase();
    if (/(image|embed|audio|speech|tts|stt|video|music|moderation|rerank)/.test(kind)) {
        return false;
    }

    const outputModalities = entry.architecture?.output_modalities;
    if (Array.isArray(outputModalities) && outputModalities.length > 0) {
        const lower = outputModalities.map(m => String(m).toLowerCase());
        if (!lower.includes("text")) return false;
    }

    const endpointTypes = entry.supported_endpoint_types || entry.endpoints;
    if (Array.isArray(endpointTypes) && endpointTypes.length > 0) {
        const lower = endpointTypes.map(t => String(t).toLowerCase());
        const supportsChat = lower.some(
            t => t.includes("openai") || t.includes("chat") || t.includes("messages") || t === "completions"
        );
        if (!supportsChat) return false;
    }

    return true;
}

function buildPublicCatalogue(rawList, defaultModel) {
    const seen = new Set();
    const models = [];

    for (const entry of rawList) {
        if (!isCompatibleFreeChatModel(entry)) continue;
        const id = entry.id.trim();
        if (seen.has(id)) continue;
        seen.add(id);

        const candidateName = typeof entry.name === "string" ? entry.name.trim() : "";
        const useRawName = candidateName && candidateName !== id && !candidateName.endsWith(":free");
        const rawName = useRawName
            ? candidateName.replace(/\s*\(free\)\s*$/i, "")
            : formatModelDisplayName(id);

        models.push({
            id,
            name: rawName,
            available: true,
            status: "online",
            isDefault: id === defaultModel
        });
    }

    models.sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name);
    });

    return models;
}

async function fetchModelCatalogue(apiKey, env, forceRefresh = false) {
    const defaultModel = String(env.UNOROUTER_DEFAULT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    const modelsEndpoint = String(env.UNOROUTER_MODELS_URL || DEFAULT_MODELS_ENDPOINT);
    const keyFingerprint = simpleFingerprint(apiKey);
    const now = Date.now();

    const cacheValid =
        catalogueCache.keyFingerprint === keyFingerprint &&
        catalogueCache.models.length > 0 &&
        now - catalogueCache.fetchedAt < MODEL_CACHE_TTL_MS;

    const withinRefreshCooldown =
        catalogueCache.keyFingerprint === keyFingerprint &&
        catalogueCache.models.length > 0 &&
        now - catalogueCache.fetchedAt < REFRESH_COOLDOWN_MS;

    if ((cacheValid && !forceRefresh) || (forceRefresh && withinRefreshCooldown)) {
        return {
            models: catalogueCache.models,
            cached: true,
            stale: false,
            fetchedAt: catalogueCache.fetchedAt
        };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), CATALOGUE_TIMEOUT_MS);

    try {
        const response = await fetch(modelsEndpoint, {
            method: "GET",
            signal: controller.signal,
            headers: {
                "Authorization": `Bearer ${apiKey}`
            }
        });

        const rawText = await response.text();
        let data = null;
        try {
            data = JSON.parse(rawText);
        } catch {
            data = null;
        }

        if (!response.ok) {
            if (response.status === 401 || response.status === 403) {
                return { error: "AI service authentication failed.", status: 502, models: [] };
            }
            throw new Error(`HTTP ${response.status}`);
        }

        const rawList = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
        const models = buildPublicCatalogue(rawList, defaultModel);

        catalogueCache = {
            keyFingerprint,
            fetchedAt: now,
            models
        };

        return {
            models,
            cached: false,
            stale: false,
            fetchedAt: now
        };
    } catch {
        if (catalogueCache.keyFingerprint === keyFingerprint && catalogueCache.models.length > 0) {
            return {
                models: catalogueCache.models,
                cached: true,
                stale: true,
                fetchedAt: catalogueCache.fetchedAt
            };
        }
        return {
            error: "Unable to load the AI model catalogue right now.",
            status: 503,
            models: []
        };
    } finally {
        clearTimeout(timeoutId);
    }
}

function sanitizeMessages(rawMessages) {
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
        return { error: "Provide at least one message." };
    }

    const trimmed = rawMessages.slice(-MAX_MESSAGES);
    const sanitized = [];

    for (const entry of trimmed) {
        if (!entry || typeof entry !== "object") {
            return { error: "Invalid message format." };
        }
        const role = entry.role === "assistant" ? "assistant" : entry.role === "user" ? "user" : null;
        if (!role) {
            return { error: "Invalid message role." };
        }
        const content = String(entry.content ?? "").trim();
        if (!content) {
            return { error: "Message content cannot be empty." };
        }
        if (content.length > MAX_MESSAGE_LENGTH) {
            return { error: `Message exceeds ${MAX_MESSAGE_LENGTH} character limit.` };
        }
        sanitized.push({ role, content });
    }

    if (sanitized[sanitized.length - 1].role !== "user") {
        return { error: "Last message must be from the user." };
    }

    return { messages: sanitized };
}

function classifyUpstreamFailure(status, data, err) {
    if (err) {
        return {
            retryable: true,
            status: err.name === "AbortError" ? 504 : 502,
            error: err.name === "AbortError"
                ? "The AI model timed out before responding."
                : "Unable to reach the AI upstream service."
        };
    }

    const errObj = data?.error && typeof data.error === "object" ? data.error : {};
    const combined = `${errObj.code || ""} ${errObj.type || ""} ${errObj.message || data?.message || ""}`.toLowerCase();

    if (status === 401 || status === 403) {
        return {
            retryable: false,
            status: 502,
            error: "AI service authentication or access permission failed. Contact the site administrator."
        };
    }

    if (status === 402) {
        return {
            retryable: false,
            status: 400,
            error: "This model requires paid credits and is unavailable on the free tier."
        };
    }

    if (status === 400 || status === 422) {
        return {
            retryable: false,
            status: 400,
            error: "The AI request was rejected as invalid. Try shortening your prompt or clearing the chat."
        };
    }

    if (status === 429) {
        if (ACCOUNT_QUOTA_PATTERN.test(combined)) {
            return {
                retryable: false,
                status: 429,
                error: "AI account quota or rate limit reached. Please try again later."
            };
        }
        if (PROVIDER_CAPACITY_PATTERN.test(combined)) {
            return {
                retryable: true,
                status: 503,
                error: "Selected model is temporarily at provider capacity."
            };
        }
        return {
            retryable: false,
            status: 429,
            error: "AI service rate limit reached. Please wait a moment before trying again."
        };
    }

    if (status === 404 || status === 408 || status === 500 || status === 502 || status === 503 || status === 504 || status === 529) {
        return {
            retryable: true,
            status: 503,
            error: "Selected AI model is temporarily busy or unavailable."
        };
    }

    return {
        retryable: false,
        status: 502,
        error: "AI service returned an unexpected error."
    };
}

async function requestCompletion(chatEndpoint, apiKey, model, systemMessage, messages) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);

    try {
        const response = await fetch(chatEndpoint, {
            method: "POST",
            signal: controller.signal,
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model,
                messages: [{ role: "system", content: systemMessage }, ...messages],
                temperature: 0.6,
                max_tokens: 1024
            })
        });

        const rawText = await response.text();
        let data = null;
        try {
            data = JSON.parse(rawText);
        } catch {
            data = null;
        }

        if (!response.ok) {
            return { ok: false, ...classifyUpstreamFailure(response.status, data, null) };
        }

        const reply = data?.choices?.[0]?.message?.content;
        if (typeof reply !== "string" || !reply.trim()) {
            return {
                ok: false,
                retryable: true,
                status: 502,
                error: "AI model returned an empty response."
            };
        }

        return {
            ok: true,
            reply: reply.trim(),
            model: typeof data?.model === "string" && data.model.trim() ? data.model.trim() : model
        };
    } catch (err) {
        return { ok: false, ...classifyUpstreamFailure(0, null, err) };
    } finally {
        clearTimeout(timeoutId);
    }
}

export function resetInternalStateForTests() {
    rateLimitStore.clear();
    catalogueCache = { keyFingerprint: "", fetchedAt: 0, models: [] };
}

export async function handleUnoRouterRequest(request, env = {}) {
    const { headers: corsHeaders, allowed } = buildCorsHeaders(request, env);
    const url = new URL(request.url);
    const isModelsRoute =
        url.pathname === "/models" ||
        url.pathname.endsWith("/models") ||
        url.searchParams.get("route") === "models";
    const isChatRoute =
        url.pathname === "/" ||
        url.pathname === "/chat" ||
        url.pathname.endsWith("/chat");

    if (request.method === "OPTIONS") {
        if (!allowed) {
            return jsonResponse({ error: "Origin not allowed." }, 403, corsHeaders);
        }
        return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (!allowed) {
        return jsonResponse({ error: "Origin not allowed by CORS policy." }, 403, corsHeaders);
    }

    const apiKey = String(env.UNOROUTER_API_KEY || "").trim();
    if (!apiKey) {
        return jsonResponse(
            { error: "AI proxy is not configured with a backend API key." },
            503,
            corsHeaders
        );
    }

    if (request.method === "GET" && isModelsRoute) {
        const limitResult = await enforceRateLimit(request, env, "models");
        if (!limitResult.allowed) {
            return jsonResponse(
                { error: "Too many model catalogue requests. Please wait a moment.", models: [] },
                429,
                corsHeaders,
                { "Retry-After": String(limitResult.retryAfter) }
            );
        }

        const forceRefresh = url.searchParams.get("refresh") === "1";
        const catalogue = await fetchModelCatalogue(apiKey, env, forceRefresh);

        if (catalogue.error && catalogue.models.length === 0) {
            return jsonResponse(
                { error: catalogue.error, models: [] },
                catalogue.status || 503,
                corsHeaders
            );
        }

        const defaultModel = String(env.UNOROUTER_DEFAULT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
        return jsonResponse(
            {
                models: catalogue.models,
                defaultModel,
                cached: Boolean(catalogue.cached),
                stale: Boolean(catalogue.stale),
                fetchedAt: catalogue.fetchedAt
            },
            200,
            corsHeaders
        );
    }

    if (request.method !== "POST" || !isChatRoute) {
        return jsonResponse({ error: "Not found or unsupported method." }, request.method === "GET" ? 404 : 405, corsHeaders);
    }

    const limitResult = await enforceRateLimit(request, env, "chat");
    if (!limitResult.allowed) {
        return jsonResponse(
            {
                error: "Rate limit exceeded. Please wait a moment before sending another message.",
                retryAfter: limitResult.retryAfter
            },
            429,
            corsHeaders,
            { "Retry-After": String(limitResult.retryAfter) }
        );
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return jsonResponse({ error: "Request payload too large." }, 413, corsHeaders);
    }

    let rawBodyText;
    try {
        rawBodyText = await request.text();
    } catch {
        return jsonResponse({ error: "Unable to read request body." }, 400, corsHeaders);
    }

    if (rawBodyText.length > MAX_BODY_BYTES) {
        return jsonResponse({ error: "Request payload too large." }, 413, corsHeaders);
    }

    let body;
    try {
        body = JSON.parse(rawBodyText);
    } catch {
        return jsonResponse({ error: "Invalid JSON request body." }, 400, corsHeaders);
    }

    const { messages, error } = sanitizeMessages(body?.messages);
    if (error) {
        return jsonResponse({ error }, 400, corsHeaders);
    }

    const defaultModel = String(env.UNOROUTER_DEFAULT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    const requestedModel = typeof body?.model === "string" && body.model.trim()
        ? body.model.trim()
        : defaultModel;

    if (!/^[a-zA-Z0-9._:/-]{3,120}$/.test(requestedModel)) {
        return jsonResponse({ error: "Invalid model identifier." }, 400, corsHeaders);
    }

    if (!requestedModel.toLowerCase().endsWith(":free")) {
        return jsonResponse(
            { error: "Only free-tier chat models are permitted in this AI Model Hub." },
            400,
            corsHeaders
        );
    }

    const catalogue = await fetchModelCatalogue(apiKey, env, false);
    const catalogueModels = catalogue.models || [];

    if (catalogueModels.length > 0) {
        const isListed = catalogueModels.some(item => item.id === requestedModel);
        if (!isListed) {
            return jsonResponse(
                { error: "Selected model is not available in the current free chat catalogue." },
                400,
                corsHeaders
            );
        }
    } else if (requestedModel !== defaultModel) {
        return jsonResponse(
            { error: "Model catalogue is temporarily unavailable. Only the default model can be used right now." },
            503,
            corsHeaders
        );
    }

    const autoFallback = body?.autoFallback !== false;
    const candidateModels = [requestedModel];

    if (autoFallback && catalogueModels.length > 0) {
        for (const item of catalogueModels) {
            if (candidateModels.length >= MAX_FALLBACK_ATTEMPTS) break;
            if (item.id !== requestedModel) {
                candidateModels.push(item.id);
            }
        }
    }

    const contextText = typeof body?.systemContext === "string"
        ? body.systemContext.trim().slice(0, MAX_CONTEXT_LENGTH)
        : "";

    const systemMessage = contextText
        ? `${BASE_SYSTEM_PROMPT}\n\nStudent workspace snapshot:\n${contextText}`
        : BASE_SYSTEM_PROMPT;

    const chatEndpoint = String(env.UNOROUTER_CHAT_URL || DEFAULT_CHAT_ENDPOINT);
    let lastFailure = null;

    for (let index = 0; index < candidateModels.length; index++) {
        const attemptModel = candidateModels[index];
        const result = await requestCompletion(chatEndpoint, apiKey, attemptModel, systemMessage, messages);

        if (result.ok) {
            const fallbackUsed = attemptModel !== requestedModel;
            const usedEntry = catalogueModels.find(m => m.id === attemptModel);
            const usedLabel = usedEntry?.name || formatModelDisplayName(attemptModel);

            return jsonResponse(
                {
                    reply: result.reply,
                    requestedModel,
                    model: attemptModel,
                    modelName: usedLabel,
                    fallbackUsed,
                    attempts: index + 1,
                    notice: fallbackUsed
                        ? `Primary model was busy; answered using backup model ${usedLabel}.`
                        : ""
                },
                200,
                corsHeaders
            );
        }

        lastFailure = result;
        if (!result.retryable) {
            return jsonResponse({ error: result.error }, result.status || 400, corsHeaders);
        }
    }

    const friendlyMessage = candidateModels.length > 1
        ? `Tried ${candidateModels.length} free AI models, but all are currently busy or unavailable. Please try again in a moment.`
        : (lastFailure?.error || "The selected AI model is currently unavailable. Try enabling Auto Fallback or trying again shortly.");

    return jsonResponse(
        { error: friendlyMessage },
        lastFailure?.status || 503,
        corsHeaders
    );
}
