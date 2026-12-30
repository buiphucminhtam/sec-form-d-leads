import { sanitizeKeyword } from './http.js';
import { ALLOWED_FORMS, DEFAULT_FORMS, searchSecEfts } from './sources/sec_efts.js';

export const FREE_TIER_MAX_RECORDS = 20;

export function dedupeKey(row) {
    return `${String(row.accessionNumber ?? '').trim()}|${String(row.form ?? '').trim().toUpperCase()}`;
}

export async function runPipeline(input = {}, deps = {}) {
    const {
        onResult = async () => {},
        onCharge = async () => ({ eventChargeLimitReached: false }),
        log = { info: () => {}, warning: () => {} },
        fetchImpl = globalThis.fetch,
        isPayingUser = true,
        retryDelayMs = 600,
        delayMs = 150,
    } = deps;

    const rawKeywords = Array.isArray(input.keywords)
        ? input.keywords.filter((k) => String(k ?? '').trim().length > 0)
        : [];
    const keywords = rawKeywords.map(sanitizeKeyword).filter(Boolean);
    if (rawKeywords.length > 0 && keywords.length === 0) {
        const message = 'All provided keywords sanitized to empty; provide alphanumeric or Unicode search terms.';
        log.warning(message);
        return {
            formsRequested: [],
            keywords: [],
            daysBack: Math.min(365, Math.max(1, Math.floor(Number(input.daysBack ?? 14) || 14))),
            maxResults: Math.min(100, Math.max(1, Math.floor(Number(input.maxResults ?? 20) || 20))),
            byForm: {},
            errors: [{ formGroup: 'input', message }],
            upstreamTotalHits: 0,
            totalFound: 0,
            totalReturned: 0,
            charges: { 'filing-lead': 0 },
            stoppedEarly: false,
            results: [],
        };
    }

    const daysBack = Math.min(365, Math.max(1, Math.floor(Number(input.daysBack ?? 14) || 14)));
    const maxResults = Math.min(100, Math.max(1, Math.floor(Number(input.maxResults ?? 20) || 20)));

    const rawForms = Array.isArray(input.forms) ? input.forms : [];
    const cleanedForms = rawForms
        .map((f) => String(f ?? '').trim().toUpperCase())
        .filter((f) => f.length > 0);
    const validForms = [...new Set(cleanedForms.filter((f) => ALLOWED_FORMS.includes(f)))];

    if (cleanedForms.length > 0 && validForms.length === 0) {
        const message = `No valid SEC form types in input. Allowed forms: ${ALLOWED_FORMS.join(', ')}.`;
        log.warning(message);
        return {
            formsRequested: [],
            keywords,
            daysBack,
            maxResults,
            byForm: {},
            errors: [{ formGroup: 'input', message }],
            upstreamTotalHits: 0,
            totalFound: 0,
            totalReturned: 0,
            charges: { 'filing-lead': 0 },
            stoppedEarly: false,
            results: [],
        };
    }

    const formsRequested = validForms.length > 0 ? validForms : [...DEFAULT_FORMS];

    const { rows: collected, errors, upstreamTotalHits = 0 } = await searchSecEfts({
        keywords,
        forms: formsRequested,
        daysBack,
        maxResults,
        userAgent: input.userAgent,
        fetchImpl,
        retryDelayMs,
        delayMs,
        log,
    });

    const seen = new Set();
    const deduped = [];
    for (const row of collected) {
        const key = dedupeKey(row);
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(row);
    }

    deduped.sort((a, b) => {
        const dateCmp = String(b.fileDate ?? '').localeCompare(String(a.fileDate ?? ''));
        if (dateCmp !== 0) return dateCmp;
        return String(b.accessionNumber ?? '').localeCompare(String(a.accessionNumber ?? ''));
    });

    const totalFound = deduped.length;
    const effectiveCap = isPayingUser ? maxResults : Math.min(maxResults, FREE_TIER_MAX_RECORDS);
    const finalRows = deduped.slice(0, effectiveCap);

    if (!isPayingUser && totalFound > FREE_TIER_MAX_RECORDS) {
        log.info(`Free-plan run capped at ${FREE_TIER_MAX_RECORDS} leads (found ${totalFound}). Upgrade to a paid Apify plan for up to 100 leads per run.`);
    }

    const charges = { 'filing-lead': 0 };
    let stoppedEarly = false;
    const pushed = [];

    for (const row of finalRows) {
        if (stoppedEarly) break;
        const chargeRes = await onCharge('filing-lead', 1);
        const charged = typeof chargeRes?.chargedCount === 'number'
            ? Math.max(0, chargeRes.chargedCount)
            : 1;
        if (chargeRes?.eventChargeLimitReached && charged === 0) {
            stoppedEarly = true;
            break;
        }
        charges['filing-lead'] += charged;
        await onResult(row);
        pushed.push(row);
        if (chargeRes?.eventChargeLimitReached) {
            stoppedEarly = true;
            break;
        }
    }

    const byForm = {};
    for (const r of pushed) {
        byForm[r.form] = (byForm[r.form] ?? 0) + 1;
    }

    return {
        formsRequested,
        keywords,
        daysBack,
        maxResults,
        byForm,
        errors,
        upstreamTotalHits,
        totalFound,
        totalReturned: pushed.length,
        charges,
        stoppedEarly,
        results: pushed,
    };
}
