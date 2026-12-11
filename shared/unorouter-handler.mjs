const DEFAULT_CHAT_ENDPOINT = "https://api.unorouter.com/v1/chat/completions";
const DEFAULT_MODELS_ENDPOINT = "https://api.unorouter.com/v1/models";
const DEFAULT_IMAGES_ENDPOINT = "https://api.unorouter.com/v1/images/generations";
const DEFAULT_EMBEDDINGS_ENDPOINT = "https://api.unorouter.com/v1/embeddings";
const DEFAULT_MODEL = "gemini-2.5-flash:free";

const MAX_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_CONTEXT_LENGTH = 2000;
const MAX_TEXT_BODY_BYTES = 32768;
const MAX_VISION_BODY_BYTES = 524288;
const MAX_FALLBACK_ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 18000;
const CATALOGUE_TIMEOUT_MS = 10000;
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 15 * 1000;

const DEFAULT_CHAT_LIMIT = 15;
const DEFAULT_MODELS_LIMIT = 30;
const DEFAULT_WINDOW_SEC = 60;

export const MODEL_CATEGORIES = [
    { id: "general", label: "General Chat", endpointType: "chat" },
    { id: "coding", label: "Coding", endpointType: "chat" },
    { id: "reasoning", label: "Reasoning", endpointType: "chat" },
    { id: "vision", label: "Vision & Multimodal", endpointType: "chat" },
    { id: "image", label: "Image Generation", endpointType: "images" },
    { id: "translation", label: "Translation", endpointType: "chat" },
    { id: "embeddings", label: "Embeddings", endpointType: "embeddings" },
    { id: "specialized", label: "Specialized Models", endpointType: "chat" }
];

const CATEGORY_MAP = new Map(MODEL_CATEGORIES.map(c => [c.id, c]));

const NSFW_MODEL_PATTERN = /(nsfw|uncensored|erotic|erotica|lewd|hentai|porn|xxx|18\+|adult-only|explicit|nudity|fetish|pony|ntr-mix|stheno|fustercluck)/i;
const UNSUPPORTED_AUDIO_VIDEO_PATTERN = /(whisper|tts|stt|speech|audio|voice|music|suno|udio|video|sora|veo|kling|runway|realtime|transcribe)/i;
const EMBEDDING_PATTERN = /(^voyage-|^text-embedding|^bge-|^e5-|^gte-|embed|embedding|rerank)/i;
const IMAGE_GEN_PATTERN = /(dall-e|imagen|flux|stable-diffusion|sdxl|midjourney|recraft|ideogram|image-gen|txt2img|kolors|hidream|agnes-image|absolutereality|albedobase-xl|anything-v5|deliberate|dreamshaper|flat-2d-animerge|icbinp|juggernaut-xl|nova-anime-xl|quiet-goodnight-xl|rev-animated)/i;
const TRANSLATION_PATTERN = /(translate|translation)/i;
const CODING_PATTERN = /(coder|codestral|swe-|tagflow-code|devstral|starcoder|codellama)/i;
const VISION_EXPLICIT_PATTERN = /(-vl\b|vl-|4\.6v|minicpm|vision|multimodal)/i;
const MULTIMODAL_CHAT_FAMILY_PATTERN = /^(gemini-(2\.5|3(\.\d+)?)-flash|gpt-(4o|4\.1|5|6))/i;
const REASONING_PATTERN = /(reasoning|calibration|\bqwq\b|\bo[134]\b|thinking|deepseek-v4|intern-s1-pro|intern-s2-preview-397b|nemotron-3-ultra|mercury-decide)/i;
const SPECIALIZED_PATTERN = /(safeguard|dots-3-note|jais|typhoon|plamo|sea-lion|allam|homura|nailong|darksoul|luminous|meromero|moonlight|nevoria|violet-lotus|chimerax|robotics|moderation)/i;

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
    models: [],
    excludedCount: 0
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
            // Fall through to in-memory limiter if binding call fails.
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
            if (/^(gpt|glm|llm|qwen|r1|v3|v4|oss)$/i.test(part)) return part.toUpperCase();
            return part[0].toUpperCase() + part.slice(1);
        })
        .join(" ");
}

function isPositivePrice(value) {
    if (value === undefined || value === null || value === "") return false;
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0;
}

function describeCategory(categoryId) {
    switch (categoryId) {
        case "coding":
            return "Optimized for programming, debugging, and code explanations.";
        case "reasoning":
            return "Suited for step-by-step math, logic, and multi-step problem solving.";
        case "vision":
            return "Supports image + text prompts for diagrams, screenshots, and study notes.";
        case "image":
            return "Generates images from text prompts via the image generation endpoint.";
        case "translation":
            return "Focused on multilingual translation and language study tasks.";
        case "embeddings":
            return "Produces numeric text vectors for semantic search and similarity (non-chat).";
        case "specialized":
            return "Domain, regional-language, document, or safety-specialized model.";
        default:
            return "General-purpose free academic chat model.";
    }
}

export function classifyModel(entry, defaultModel = DEFAULT_MODEL) {
    if (!entry || typeof entry !== "object") return null;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!/^[a-zA-Z0-9._:/-]{3,120}$/.test(id)) return null;

    // Enforce free-only models.
    if (!id.toLowerCase().endsWith(":free")) return null;
    if (entry.pricing && typeof entry.pricing === "object") {
        if (isPositivePrice(entry.pricing.prompt) || isPositivePrice(entry.pricing.completion)) {
            return null;
        }
    }

    // Check online/active availability.
    if (
        entry.active === false ||
        entry.available === false ||
        entry.enabled === false ||
        entry.online === false
    ) {
        return null;
    }

    const status = typeof entry.status === "string" ? entry.status.trim().toLowerCase() : "";
    if (status && OFFLINE_STATUSES.has(status)) return null;

    const rawDesc = typeof entry.description === "string" ? entry.description.trim() : "";
    const labelText = `${id} ${String(entry.name || "")} ${rawDesc}`;

    // Exclude NSFW and unsupported audio/video/realtime modalities.
    if (NSFW_MODEL_PATTERN.test(labelText)) return null;
    if (UNSUPPORTED_AUDIO_VIDEO_PATTERN.test(labelText)) return null;

    const kind = `${String(entry.type || "")} ${String(entry.task || "")}`.toLowerCase();
    if (/(audio|speech|tts|stt|video|music|realtime)/.test(kind)) return null;

    const inputModalities = Array.isArray(entry.architecture?.input_modalities)
        ? entry.architecture.input_modalities.map(m => String(m).toLowerCase())
        : [];
    const outputModalities = Array.isArray(entry.architecture?.output_modalities)
        ? entry.architecture.output_modalities.map(m => String(m).toLowerCase())
        : [];
    const endpointTypes = Array.isArray(entry.supported_endpoint_types || entry.endpoints)
        ? (entry.supported_endpoint_types || entry.endpoints).map(t => String(t).toLowerCase())
        : [];

    const hasApiMetadata =
        inputModalities.length > 0 ||
        outputModalities.length > 0 ||
        endpointTypes.length > 0 ||
        Boolean(kind.trim());

    let category = "general";
    let endpointType = "chat";
    const capabilities = [];

    const isEmbeddingByMeta =
        kind.includes("embed") ||
        kind.includes("rerank") ||
        (endpointTypes.length > 0 && endpointTypes.every(t => t.includes("embed")));
    const isImageGenByMeta =
        kind.includes("image") ||
        (outputModalities.length > 0 && outputModalities.includes("image") && !outputModalities.includes("text")) ||
        (endpointTypes.length > 0 && endpointTypes.every(t => t.includes("image")));
    const hasVisionByMeta = inputModalities.includes("image");

    if (isEmbeddingByMeta || EMBEDDING_PATTERN.test(id)) {
        category = "embeddings";
        endpointType = "embeddings";
        capabilities.push("embeddings");
    } else if ((isImageGenByMeta || IMAGE_GEN_PATTERN.test(id)) && !VISION_EXPLICIT_PATTERN.test(id)) {
        category = "image";
        endpointType = "images";
        capabilities.push("imageGen");
    } else if (TRANSLATION_PATTERN.test(id) || kind.includes("translat")) {
        category = "translation";
        capabilities.push("chat", "translation");
    } else if (CODING_PATTERN.test(id) || kind.includes("code")) {
        category = "coding";
        capabilities.push("chat", "coding");
    } else if (hasVisionByMeta || VISION_EXPLICIT_PATTERN.test(id)) {
        category = "vision";
        capabilities.push("chat", "vision");
    } else if (REASONING_PATTERN.test(id) || kind.includes("reason")) {
        category = "reasoning";
        capabilities.push("chat", "reasoning");
    } else if (SPECIALIZED_PATTERN.test(id) || kind.includes("moderation")) {
        category = "specialized";
        capabilities.push("chat", "specialized");
    } else {
        category = "general";
        capabilities.push("chat");
        if (MULTIMODAL_CHAT_FAMILY_PATTERN.test(id)) {
            capabilities.push("vision");
        }
    }

    const candidateName = typeof entry.name === "string" ? entry.name.trim() : "";
    const useRawName = candidateName && candidateName !== id && !candidateName.endsWith(":free");
    const displayName = useRawName
        ? candidateName.replace(/\s*\(free\)\s*$/i, "")
        : formatModelDisplayName(id);

    const categoryMeta = CATEGORY_MAP.get(category) || CATEGORY_MAP.get("general");
    const description = rawDesc
        ? rawDesc.slice(0, 180)
        : describeCategory(category);

    return {
        id,
        name: displayName,
        category,
        categoryLabel: categoryMeta.label,
        capabilities,
        endpointType,
        description,
        verifiedVia: hasApiMetadata ? "api-metadata" : "live-id-catalog",
        available: true,
        status: "online",
        isDefault: id === defaultModel
    };
}

export function isCompatibleFreeChatModel(entry) {
    const classified = classifyModel(entry);
    return Boolean(classified && classified.endpointType === "chat");
}

function buildPublicCatalogue(rawList, defaultModel) {
    const seen = new Set();
    const models = [];
    let excludedCount = 0;

    for (const entry of rawList) {
        const classified = classifyModel(entry, defaultModel);
        if (!classified) {
            excludedCount++;
            continue;
        }
        if (seen.has(classified.id)) continue;
        seen.add(classified.id);
        models.push(classified);
    }

    models.sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name);
    });

    return { models, excludedCount };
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
            excludedCount: catalogueCache.excludedCount,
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
        const { models, excludedCount } = buildPublicCatalogue(rawList, defaultModel);

        catalogueCache = {
            keyFingerprint,
            fetchedAt: now,
            models,
            excludedCount
        };

        return {
            models,
            excludedCount,
            cached: false,
            stale: false,
            fetchedAt: now
        };
    } catch {
        if (catalogueCache.keyFingerprint === keyFingerprint && catalogueCache.models.length > 0) {
            return {
                models: catalogueCache.models,
                excludedCount: catalogueCache.excludedCount,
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
    let hasVision = false;

    for (const entry of trimmed) {
        if (!entry || typeof entry !== "object") {
            return { error: "Invalid message format." };
        }
        const role = entry.role === "assistant" ? "assistant" : entry.role === "user" ? "user" : null;
        if (!role) {
            return { error: "Invalid message role." };
        }

        if (Array.isArray(entry.content)) {
            if (role !== "user") {
                return { error: "Only user messages may contain multimodal parts." };
            }
            const cleanParts = [];
            for (const part of entry.content.slice(0, 4)) {
                if (!part || typeof part !== "object") continue;
                if (part.type === "text") {
                    const txt = String(part.text ?? "").trim();
                    if (txt.length > MAX_MESSAGE_LENGTH) {
                        return { error: `Message exceeds ${MAX_MESSAGE_LENGTH} character limit.` };
                    }
                    if (txt) cleanParts.push({ type: "text", text: txt });
                } else if (part.type === "image_url" && part.image_url?.url) {
                    const imgUrl = String(part.image_url.url).trim();
                    const isValidDataImage = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(imgUrl);
                    const isHttpsImage = /^https:\/\/[^\s]+$/i.test(imgUrl);
                    if (!isValidDataImage && !isHttpsImage) {
                        return { error: "Invalid image attachment format." };
                    }
                    hasVision = true;
                    cleanParts.push({ type: "image_url", image_url: { url: imgUrl } });
                }
            }
            if (cleanParts.length === 0) {
                return { error: "Message content cannot be empty." };
            }
            sanitized.push({ role, content: cleanParts });
            continue;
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

    return { messages: sanitized, hasVision };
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
            error: "The AI request was rejected as invalid. Try shortening your prompt or choosing a compatible model."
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

async function postUpstreamJson(endpoint, apiKey, payload) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);

    try {
        const response = await fetch(endpoint, {
            method: "POST",
            signal: controller.signal,
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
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

        return { ok: true, data };
    } catch (err) {
        return { ok: false, ...classifyUpstreamFailure(0, null, err) };
    } finally {
        clearTimeout(timeoutId);
    }
}

async function requestCompletion(chatEndpoint, apiKey, model, systemMessage, messages) {
    const res = await postUpstreamJson(chatEndpoint, apiKey, {
        model,
        messages: [{ role: "system", content: systemMessage }, ...messages],
        temperature: 0.6,
        max_tokens: 1024
    });

    if (!res.ok) return res;

    const reply = res.data?.choices?.[0]?.message?.content;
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
        model: typeof res.data?.model === "string" && res.data.model.trim() ? res.data.model.trim() : model
    };
}

function selectFallbackCandidates(requestedEntry, catalogueModels, autoFallback, requireVision) {
    const candidates = [requestedEntry.id];
    if (!autoFallback || catalogueModels.length === 0) return candidates;

    const sameCategory = catalogueModels.filter(item =>
        item.id !== requestedEntry.id &&
        item.endpointType === requestedEntry.endpointType &&
        item.category === requestedEntry.category &&
        (!requireVision || item.capabilities.includes("vision"))
    );

    const crossCategoryCompatible = catalogueModels.filter(item =>
        item.id !== requestedEntry.id &&
        item.endpointType === requestedEntry.endpointType &&
        item.category !== requestedEntry.category &&
        (!requireVision || item.capabilities.includes("vision"))
    );

    for (const item of [...sameCategory, ...crossCategoryCompatible]) {
        if (candidates.length >= MAX_FALLBACK_ATTEMPTS) break;
        candidates.push(item.id);
    }

    return candidates;
}

export function resetInternalStateForTests() {
    rateLimitStore.clear();
    catalogueCache = { keyFingerprint: "", fetchedAt: 0, models: [], excludedCount: 0 };
}

export async function handleUnoRouterRequest(request, env = {}) {
    const { headers: corsHeaders, allowed } = buildCorsHeaders(request, env);
    const url = new URL(request.url);
    const routeParam = url.searchParams.get("route");

    const isModelsRoute =
        url.pathname === "/models" ||
        url.pathname.endsWith("/models") ||
        routeParam === "models";
    const isImagesRoute =
        url.pathname === "/images" ||
        url.pathname.endsWith("/images") ||
        routeParam === "images";
    const isEmbeddingsRoute =
        url.pathname === "/embeddings" ||
        url.pathname.endsWith("/embeddings") ||
        routeParam === "embeddings";
    const isChatRoute =
        !isImagesRoute &&
        !isEmbeddingsRoute &&
        (url.pathname === "/" ||
            url.pathname === "/chat" ||
            url.pathname.endsWith("/chat") ||
            routeParam === "chat");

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
                { error: catalogue.error, models: [], categories: MODEL_CATEGORIES },
                catalogue.status || 503,
                corsHeaders
            );
        }

        const defaultModel = String(env.UNOROUTER_DEFAULT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
        const categoryCounts = {};
        for (const cat of MODEL_CATEGORIES) {
            categoryCounts[cat.id] = catalogue.models.filter(m =>
                m.category === cat.id || (cat.id === "vision" && m.capabilities.includes("vision"))
            ).length;
        }

        return jsonResponse(
            {
                models: catalogue.models,
                categories: MODEL_CATEGORIES.map(cat => ({ ...cat, count: categoryCounts[cat.id] || 0 })),
                excludedCount: catalogue.excludedCount || 0,
                defaultModel,
                cached: Boolean(catalogue.cached),
                stale: Boolean(catalogue.stale),
                fetchedAt: catalogue.fetchedAt
            },
            200,
            corsHeaders
        );
    }

    if (request.method !== "POST" || (!isChatRoute && !isImagesRoute && !isEmbeddingsRoute)) {
        return jsonResponse({ error: "Not found or unsupported method." }, request.method === "GET" ? 404 : 405, corsHeaders);
    }

    const limitResult = await enforceRateLimit(request, env, "chat");
    if (!limitResult.allowed) {
        return jsonResponse(
            {
                error: "Rate limit exceeded. Please wait a moment before sending another request.",
                retryAfter: limitResult.retryAfter
            },
            429,
            corsHeaders,
            { "Retry-After": String(limitResult.retryAfter) }
        );
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_VISION_BODY_BYTES) {
        return jsonResponse({ error: "Request payload too large." }, 413, corsHeaders);
    }

    let rawBodyText;
    try {
        rawBodyText = await request.text();
    } catch {
        return jsonResponse({ error: "Unable to read request body." }, 400, corsHeaders);
    }

    if (rawBodyText.length > MAX_VISION_BODY_BYTES) {
        return jsonResponse({ error: "Request payload too large." }, 413, corsHeaders);
    }

    let body;
    try {
        body = JSON.parse(rawBodyText);
    } catch {
        return jsonResponse({ error: "Invalid JSON request body." }, 400, corsHeaders);
    }

    const defaultModel = String(env.UNOROUTER_DEFAULT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    const requestedModelId = typeof body?.model === "string" && body.model.trim()
        ? body.model.trim()
        : (isChatRoute ? defaultModel : "");

    if (!requestedModelId || !/^[a-zA-Z0-9._:/-]{3,120}$/.test(requestedModelId)) {
        return jsonResponse({ error: "Invalid or missing model identifier." }, 400, corsHeaders);
    }

    if (!requestedModelId.toLowerCase().endsWith(":free")) {
        return jsonResponse(
            { error: "Only free-tier models are permitted in this AI Model Hub." },
            400,
            corsHeaders
        );
    }

    const catalogue = await fetchModelCatalogue(apiKey, env, false);
    const catalogueModels = catalogue.models || [];
    const autoFallback = body?.autoFallback !== false;
    let requestedEntry = null;
    let substitutedDefault = false;

    if (catalogueModels.length > 0) {
        requestedEntry = catalogueModels.find(item => item.id === requestedModelId) || null;
        if (!requestedEntry) {
            if (isChatRoute && requestedModelId === defaultModel && autoFallback) {
                requestedEntry =
                    catalogueModels.find(item => item.endpointType === "chat" && item.category === "general") ||
                    catalogueModels.find(item => item.endpointType === "chat") ||
                    null;
                substitutedDefault = Boolean(requestedEntry);
            }
            if (!requestedEntry) {
                return jsonResponse(
                    { error: "Selected model is not available in the verified free catalogue." },
                    400,
                    corsHeaders
                );
            }
        }
    } else if (isChatRoute && requestedModelId === defaultModel) {
        requestedEntry = {
            id: defaultModel,
            name: formatModelDisplayName(defaultModel),
            category: "general",
            capabilities: ["chat", "vision"],
            endpointType: "chat"
        };
    } else {
        return jsonResponse(
            { error: "Model catalogue is temporarily unavailable. Only the default chat model can be used right now." },
            503,
            corsHeaders
        );
    }

    // -----------------------------------------
    // ROUTE: IMAGE GENERATION (POST /images)
    // -----------------------------------------
    if (isImagesRoute) {
        if (rawBodyText.length > MAX_TEXT_BODY_BYTES) {
            return jsonResponse({ error: "Image prompt payload too large." }, 413, corsHeaders);
        }
        if (requestedEntry.endpointType !== "images") {
            return jsonResponse(
                { error: "Selected model does not support image generation." },
                400,
                corsHeaders
            );
        }
        const prompt = String(body?.prompt ?? "").trim();
        if (!prompt || prompt.length > 1000) {
            return jsonResponse({ error: "Provide an image prompt between 1 and 1000 characters." }, 400, corsHeaders);
        }

        const candidateModels = selectFallbackCandidates(requestedEntry, catalogueModels, autoFallback, false);
        const imagesEndpoint = String(env.UNOROUTER_IMAGES_URL || DEFAULT_IMAGES_ENDPOINT);
        let lastFailure = null;

        for (let i = 0; i < candidateModels.length; i++) {
            const attemptModel = candidateModels[i];
            const res = await postUpstreamJson(imagesEndpoint, apiKey, {
                model: attemptModel,
                prompt,
                n: 1,
                size: "1024x1024"
            });

            if (res.ok) {
                const images = Array.isArray(res.data?.data)
                    ? res.data.data
                        .map(item => item?.url || (item?.b64_json ? `data:image/png;base64,${item.b64_json}` : ""))
                        .filter(Boolean)
                    : [];
                if (images.length > 0) {
                    const fallbackUsed = attemptModel !== requestedModelId;
                    const usedEntry = catalogueModels.find(m => m.id === attemptModel);
                    const usedLabel = usedEntry?.name || formatModelDisplayName(attemptModel);
                    return jsonResponse(
                        {
                            images,
                            requestedModel: requestedModelId,
                            model: attemptModel,
                            modelName: usedLabel,
                            fallbackUsed,
                            attempts: i + 1,
                            notice: fallbackUsed
                                ? `Primary image model was busy; generated using ${usedLabel}.`
                                : ""
                        },
                        200,
                        corsHeaders
                    );
                }
                lastFailure = { retryable: true, status: 502, error: "Image model returned no image data." };
            } else {
                lastFailure = res;
            }

            if (!lastFailure.retryable) {
                return jsonResponse({ error: lastFailure.error }, lastFailure.status || 400, corsHeaders);
            }
        }

        return jsonResponse(
            { error: lastFailure?.error || "Image generation models are currently unavailable." },
            lastFailure?.status || 503,
            corsHeaders
        );
    }

    // -----------------------------------------
    // ROUTE: EMBEDDINGS (POST /embeddings)
    // -----------------------------------------
    if (isEmbeddingsRoute) {
        if (rawBodyText.length > MAX_TEXT_BODY_BYTES) {
            return jsonResponse({ error: "Embeddings payload too large." }, 413, corsHeaders);
        }
        if (requestedEntry.endpointType !== "embeddings") {
            return jsonResponse(
                { error: "Selected model is not an embedding model." },
                400,
                corsHeaders
            );
        }
        const inputText = String(body?.input ?? "").trim();
        if (!inputText || inputText.length > MAX_MESSAGE_LENGTH) {
            return jsonResponse(
                { error: `Provide input text between 1 and ${MAX_MESSAGE_LENGTH} characters.` },
                400,
                corsHeaders
            );
        }

        const candidateModels = selectFallbackCandidates(requestedEntry, catalogueModels, autoFallback, false);
        const embeddingsEndpoint = String(env.UNOROUTER_EMBEDDINGS_URL || DEFAULT_EMBEDDINGS_ENDPOINT);
        let lastFailure = null;

        for (let i = 0; i < candidateModels.length; i++) {
            const attemptModel = candidateModels[i];
            const res = await postUpstreamJson(embeddingsEndpoint, apiKey, {
                model: attemptModel,
                input: inputText
            });

            if (res.ok) {
                const vector = res.data?.data?.[0]?.embedding;
                if (Array.isArray(vector) && vector.length > 0) {
                    const fallbackUsed = attemptModel !== requestedModelId;
                    const usedEntry = catalogueModels.find(m => m.id === attemptModel);
                    const usedLabel = usedEntry?.name || formatModelDisplayName(attemptModel);
                    return jsonResponse(
                        {
                            dimensions: vector.length,
                            preview: vector.slice(0, 8),
                            vector,
                            requestedModel: requestedModelId,
                            model: attemptModel,
                            modelName: usedLabel,
                            fallbackUsed,
                            attempts: i + 1,
                            notice: fallbackUsed
                                ? `Primary embedding model was busy; computed using ${usedLabel}.`
                                : ""
                        },
                        200,
                        corsHeaders
                    );
                }
                lastFailure = { retryable: true, status: 502, error: "Embedding model returned no vector." };
            } else {
                lastFailure = res;
            }

            if (!lastFailure.retryable) {
                return jsonResponse({ error: lastFailure.error }, lastFailure.status || 400, corsHeaders);
            }
        }

        return jsonResponse(
            { error: lastFailure?.error || "Embedding models are currently unavailable." },
            lastFailure?.status || 503,
            corsHeaders
        );
    }

    // -----------------------------------------
    // ROUTE: CHAT / VISION (POST / or /chat)
    // -----------------------------------------
    if (requestedEntry.endpointType !== "chat") {
        return jsonResponse(
            {
                error: requestedEntry.endpointType === "images"
                    ? "Image generation models cannot be used in text chat. Switch to Image Generation mode."
                    : "Embedding models cannot be used for normal chat. Switch to Embeddings mode."
            },
            400,
            corsHeaders
        );
    }

    const { messages, hasVision, error } = sanitizeMessages(body?.messages);
    if (error) {
        return jsonResponse({ error }, 400, corsHeaders);
    }

    if (!hasVision && rawBodyText.length > MAX_TEXT_BODY_BYTES) {
        return jsonResponse({ error: "Text request payload too large." }, 413, corsHeaders);
    }

    if (hasVision && !requestedEntry.capabilities.includes("vision")) {
        return jsonResponse(
            { error: "Text-only models cannot process images. Select a Vision & Multimodal model." },
            400,
            corsHeaders
        );
    }

    const candidateModels = selectFallbackCandidates(requestedEntry, catalogueModels, autoFallback, hasVision);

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
            const fallbackUsed = substitutedDefault || attemptModel !== requestedModelId;
            const usedEntry = catalogueModels.find(m => m.id === attemptModel);
            const usedLabel = usedEntry?.name || formatModelDisplayName(attemptModel);

            return jsonResponse(
                {
                    reply: result.reply,
                    requestedModel: requestedModelId,
                    model: attemptModel,
                    modelName: usedLabel,
                    fallbackUsed,
                    attempts: index + 1,
                    notice: fallbackUsed
                        ? `Primary model was unavailable or busy; answered using backup model ${usedLabel}.`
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
        ? `Tried ${candidateModels.length} compatible free AI models, but all are currently busy or unavailable. Please try again in a moment.`
        : (lastFailure?.error || "The selected AI model is currently unavailable. Try enabling Auto Fallback or trying again shortly.");

    return jsonResponse(
        { error: friendlyMessage },
        lastFailure?.status || 503,
        corsHeaders
    );
}
