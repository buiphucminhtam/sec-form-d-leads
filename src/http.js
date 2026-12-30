export const DEFAULT_USER_AGENT = `SecFormDLeads/1.0 (${['filings', 'publicfilings.org'].join('@')})`;

export function resolveUserAgent(override) {
    const cleaned = String(override ?? '')
        .replace(/[^\x20-\x7E]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return cleaned.length > 0 ? cleaned.slice(0, 200) : DEFAULT_USER_AGENT;
}

export function sanitizeKeyword(raw) {
    return String(raw ?? '')
        .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function dateOffsetIso(daysBack = 14) {
    const now = new Date();
    const start = new Date(now);
    const clampedDays = Math.max(1, Math.min(365, Math.floor(Number(daysBack) || 14)));
    start.setUTCDate(now.getUTCDate() - clampedDays);
    return {
        start: start.toISOString().slice(0, 10),
        end: now.toISOString().slice(0, 10),
    };
}

export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headers, fallbackMs) {
    const raw = headers?.get?.('retry-after');
    if (raw) {
        const seconds = Number(raw);
        if (Number.isFinite(seconds) && seconds >= 0) {
            return Math.min(3000, Math.round(seconds * 1000));
        }
    }
    return fallbackMs;
}

export async function fetchJsonWithRetry(url, options = {}) {
    const {
        method = 'GET',
        headers = {},
        userAgent = DEFAULT_USER_AGENT,
        timeoutMs = 15000,
        retries = 2,
        retryDelayMs = 600,
        allow404 = false,
        fetchImpl = globalThis.fetch,
    } = options;

    const reqHeaders = {
        'User-Agent': resolveUserAgent(userAgent),
        Accept: 'application/json',
        ...headers,
    };

    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const resp = await fetchImpl(url, {
                method,
                headers: reqHeaders,
                signal: controller.signal,
            });

            if (resp.status === 404 && allow404) {
                return { status: 404, data: null };
            }

            if ((resp.status === 429 || resp.status >= 500) && attempt < retries) {
                const waitMs = parseRetryAfterMs(resp.headers, retryDelayMs * (attempt + 1));
                clearTimeout(timer);
                await sleep(waitMs);
                continue;
            }

            if (resp.status === 403) {
                const text = await resp.text().catch(() => '');
                throw new Error(`HTTP 403 (blocked or rate-limited) for ${url}: ${text.slice(0, 160)}`);
            }

            if (!resp.ok) {
                const text = await resp.text().catch(() => '');
                throw new Error(`HTTP ${resp.status} for ${url}: ${text.slice(0, 160)}`);
            }

            const contentType = String(resp.headers?.get?.('content-type') ?? '');
            if (contentType && !/json/i.test(contentType)) {
                const text = await resp.text().catch(() => '');
                throw new Error(`Non-JSON response (HTTP ${resp.status}, content-type: ${contentType}) for ${url}: ${text.slice(0, 160)}`);
            }

            let data;
            try {
                data = await resp.json();
            } catch (parseErr) {
                throw new Error(`Invalid JSON response for ${url}: ${String(parseErr?.message ?? parseErr).slice(0, 120)}`);
            }
            return { status: resp.status, data };
        } catch (err) {
            lastError = err;
            const retryable = err?.name === 'AbortError' || /fetch failed|ECONNRESET|ETIMEDOUT/i.test(String(err?.message));
            if (retryable && attempt < retries) {
                clearTimeout(timer);
                await sleep(retryDelayMs * (attempt + 1));
                continue;
            }
            throw err;
        } finally {
            clearTimeout(timer);
        }
    }
    throw lastError ?? new Error(`Failed request for ${url}`);
}
