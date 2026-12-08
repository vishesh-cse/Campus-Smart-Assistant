const UNOROUTER_ENDPOINT = "https://api.unorouter.com/v1/chat/completions";
const DEFAULT_MODEL = "unorouter/glm-4.5-flash:free";
const MAX_MESSAGES = 20;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_CONTEXT_LENGTH = 2000;
const UPSTREAM_TIMEOUT_MS = 25000;

const BASE_SYSTEM_PROMPT = [
    "You are CampusAssist AI Help Desk, a concise, accurate academic assistant for college and university students.",
    "Help students understand programming and course concepts, plan study sessions, summarize their notes, and use Campus Smart Assistant features (Attendance, Timetable, Assignments, Study Goals).",
    "Keep explanations structured, clear, and honest. If something is uncertain or missing from the student's context, say so clearly."
].join(" ");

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
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin"
    };

    if (allowOrigin) {
        headers["Access-Control-Allow-Origin"] = allowOrigin;
    }

    return { headers, allowed: originAllowed };
}

function jsonResponse(payload, status, corsHeaders) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...corsHeaders
        }
    });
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

export async function handleUnoRouterRequest(request, env = {}) {
    const { headers: corsHeaders, allowed } = buildCorsHeaders(request, env);

    if (request.method === "OPTIONS") {
        if (!allowed) {
            return jsonResponse({ error: "Origin not allowed." }, 403, corsHeaders);
        }
        return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed. Use POST." }, 405, corsHeaders);
    }

    if (!allowed) {
        return jsonResponse({ error: "Origin not allowed by CORS policy." }, 403, corsHeaders);
    }

    const apiKey = String(env.UNOROUTER_API_KEY || "").trim();
    if (!apiKey) {
        return jsonResponse(
            { error: "Server proxy is missing UNOROUTER_API_KEY environment variable." },
            503,
            corsHeaders
        );
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: "Invalid JSON request body." }, 400, corsHeaders);
    }

    const { messages, error } = sanitizeMessages(body?.messages);
    if (error) {
        return jsonResponse({ error }, 400, corsHeaders);
    }

    const requestedModel = typeof body?.model === "string" ? body.model.trim() : "";
    const model = requestedModel && /^[a-zA-Z0-9._:/-]{3,100}$/.test(requestedModel)
        ? requestedModel
        : String(env.UNOROUTER_DEFAULT_MODEL || DEFAULT_MODEL);

    const contextText = typeof body?.systemContext === "string"
        ? body.systemContext.trim().slice(0, MAX_CONTEXT_LENGTH)
        : "";

    const systemMessage = contextText
        ? `${BASE_SYSTEM_PROMPT}\n\nStudent workspace snapshot:\n${contextText}`
        : BASE_SYSTEM_PROMPT;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

    try {
        const upstreamResponse = await fetch(UNOROUTER_ENDPOINT, {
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

        const rawText = await upstreamResponse.text();
        let data = null;
        try {
            data = JSON.parse(rawText);
        } catch {
            data = null;
        }

        if (!upstreamResponse.ok) {
            const upstreamMsg = data?.error?.message || data?.message || "";
            if (upstreamResponse.status === 401 || upstreamResponse.status === 403) {
                return jsonResponse(
                    { error: "UnoRouter rejected the backend API key. Verify UNOROUTER_API_KEY." },
                    502,
                    corsHeaders
                );
            }
            if (upstreamResponse.status === 429) {
                return jsonResponse(
                    { error: "UnoRouter rate limit or free-tier quota reached. Please try again shortly." },
                    429,
                    corsHeaders
                );
            }
            return jsonResponse(
                { error: upstreamMsg || `UnoRouter returned HTTP ${upstreamResponse.status}.` },
                upstreamResponse.status >= 400 && upstreamResponse.status < 500 ? 400 : 502,
                corsHeaders
            );
        }

        const reply = data?.choices?.[0]?.message?.content;
        if (typeof reply !== "string" || !reply.trim()) {
            return jsonResponse(
                { error: "UnoRouter returned an empty response." },
                502,
                corsHeaders
            );
        }

        return jsonResponse(
            {
                reply: reply.trim(),
                model: data?.model || model,
                usage: data?.usage || null
            },
            200,
            corsHeaders
        );
    } catch (err) {
        if (err?.name === "AbortError") {
            return jsonResponse({ error: "UnoRouter request timed out. Please try again." }, 504, corsHeaders);
        }
        return jsonResponse({ error: "Unable to reach UnoRouter upstream service." }, 502, corsHeaders);
    } finally {
        clearTimeout(timeoutId);
    }
}
