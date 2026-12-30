import { dateOffsetIso, fetchJsonWithRetry, resolveUserAgent, sleep } from '../http.js';

export const SEC_EFTS_ENDPOINT = 'https://efts.sec.gov/LATEST/search-index';
export const ALLOWED_FORMS = ['D', 'D/A', '4'];
export const DEFAULT_FORMS = ['D', 'D/A'];
export const PAGE_SIZE = 100;
export const MAX_PAGES_PER_GROUP = 3;

function firstNonEmpty(arr) {
    if (!Array.isArray(arr)) return null;
    for (const item of arr) {
        const s = String(item ?? '').trim();
        if (s.length > 0) return s;
    }
    return null;
}

function uniqueStrings(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
        const s = String(item ?? '').trim();
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
    }
    return out;
}

export function parseDisplayName(raw, extractTicker = false) {
    let text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return { name: null, ticker: null, cik: null };

    let cik = null;
    const cikMatch = text.match(/\(CIK\s+(\d+)\)\s*$/i);
    if (cikMatch) {
        cik = cikMatch[1];
        text = text.slice(0, cikMatch.index).trim();
    }

    let ticker = null;
    if (extractTicker) {
        const tickerMatch = text.match(/\(([A-Z0-9][A-Z0-9.\-]{0,9})\)\s*$/);
        if (tickerMatch) {
            ticker = tickerMatch[1];
            text = text.slice(0, tickerMatch.index).trim();
        }
    }

    return {
        name: text.length > 0 ? text : null,
        ticker,
        cik,
    };
}

export function buildFormQueryGroups(forms = DEFAULT_FORMS) {
    const normalized = uniqueStrings(forms.map((f) => String(f ?? '').trim().toUpperCase()))
        .filter((f) => ALLOWED_FORMS.includes(f));
    const groups = [];

    // SEC EFTS returns both D and D/A when queried with forms=D, whereas forms=D,D/A drops D filings.
    if (normalized.includes('D')) {
        const allowed = new Set(normalized.filter((f) => f === 'D' || f === 'D/A'));
        groups.push({ formParam: 'D', allowed });
    } else if (normalized.includes('D/A')) {
        groups.push({ formParam: 'D/A', allowed: new Set(['D/A']) });
    }

    if (normalized.includes('4')) {
        groups.push({ formParam: '4', allowed: new Set(['4']) });
    }

    return groups;
}

export function buildEftsUrl({ keywords = [], formParam = 'D', startDate, endDate, from = 0 }) {
    const url = new URL(SEC_EFTS_ENDPOINT);
    if (keywords.length === 1) {
        url.searchParams.set('q', keywords[0]);
    } else if (keywords.length > 1) {
        url.searchParams.set('q', keywords.join(' OR '));
    }
    url.searchParams.set('forms', formParam);
    url.searchParams.set('dateRange', 'custom');
    url.searchParams.set('startdt', startDate);
    url.searchParams.set('enddt', endDate);
    if (from > 0) {
        url.searchParams.set('from', String(from));
    }
    return url.toString();
}

export function normalizeEftsHit(hit, fetchedAt = new Date().toISOString()) {
    const source = hit?._source ?? {};
    const hitId = String(hit?._id ?? '').trim();
    const colonIdx = hitId.indexOf(':');
    const idAccession = colonIdx >= 0 ? hitId.slice(0, colonIdx) : hitId;
    const docFilename = colonIdx >= 0 ? hitId.slice(colonIdx + 1).trim() : '';

    const accessionNumber = String(source.adsh ?? idAccession ?? '').trim();
    const form = String(source.form ?? source.file_type ?? '').trim().toUpperCase();
    if (!accessionNumber || !form) return null;

    const ciks = uniqueStrings(source.ciks);
    const displayNames = Array.isArray(source.display_names) ? source.display_names : [];

    let cik = '';
    let entityName = '';
    let issuerName = null;
    let reportingOwnerName = null;
    let ticker = null;

    if (form === '4') {
        const ownerParsed = parseDisplayName(displayNames[0], false);
        const issuerParsed = displayNames.length > 1
            ? parseDisplayName(displayNames[1], true)
            : { name: null, ticker: null, cik: null };
        reportingOwnerName = ownerParsed.name;
        issuerName = issuerParsed.name;
        ticker = issuerParsed.ticker;
        cik = ciks[1] || issuerParsed.cik || ciks[0] || ownerParsed.cik || '';
        entityName = issuerName || reportingOwnerName || (cik ? `CIK ${cik}` : 'Unknown Entity');
    } else {
        const primary = parseDisplayName(displayNames[0], false);
        cik = ciks[0] || primary.cik || '';
        entityName = primary.name || (cik ? `CIK ${cik}` : 'Unknown Entity');
        issuerName = entityName;
    }

    const numericCik = cik.replace(/\D/g, '').replace(/^0+/, '') || '0';
    const adshNoDash = accessionNumber.replace(/-/g, '');
    const baseArchiveUrl = cik
        ? `https://www.sec.gov/Archives/edgar/data/${numericCik}/${adshNoDash}`
        : '';
    const edgarIndexUrl = baseArchiveUrl ? `${baseArchiveUrl}/${accessionNumber}-index.htm` : '';

    const safeDoc = docFilename && !docFilename.includes('..') && !docFilename.startsWith('/')
        ? docFilename
        : '';
    const xsl = String(source.xsl ?? '').trim();
    const safeXsl = /^xsl[A-Za-z0-9_-]+$/.test(xsl) ? xsl : '';
    let filingUrl = edgarIndexUrl;
    if (baseArchiveUrl && safeDoc) {
        filingUrl = safeXsl
            ? `${baseArchiveUrl}/${safeXsl}/${safeDoc}`
            : `${baseArchiveUrl}/${safeDoc}`;
    }

    return {
        form,
        accessionNumber,
        fileNumber: firstNonEmpty(source.file_num),
        cik,
        entityName,
        issuerName,
        reportingOwnerName,
        ticker,
        fileDate: source.file_date ? String(source.file_date).trim() : null,
        periodEnding: source.period_ending ? String(source.period_ending).trim() : null,
        businessLocation: firstNonEmpty(source.biz_locations),
        businessState: firstNonEmpty(source.biz_states),
        incorporationState: firstNonEmpty(source.inc_states),
        items: uniqueStrings(source.items),
        sicCodes: uniqueStrings(source.sics),
        filingUrl,
        edgarIndexUrl,
        fetchedAt,
    };
}

export async function searchSecEfts(options = {}) {
    const {
        keywords = [],
        forms = DEFAULT_FORMS,
        daysBack = 14,
        maxResults = 20,
        userAgent,
        fetchImpl = globalThis.fetch,
        retryDelayMs = 600,
        delayMs = 150,
        log = { warning: () => {} },
    } = options;

    const groups = buildFormQueryGroups(forms);
    if (groups.length === 0) {
        return { rows: [], errors: [], upstreamTotalHits: 0 };
    }

    const { start: startDate, end: endDate } = dateOffsetIso(daysBack);
    const resolvedUa = resolveUserAgent(userAgent);
    const fetchedAt = new Date().toISOString();
    const rows = [];
    const errors = [];
    let upstreamTotalHits = 0;
    let requestsSent = 0;

    for (const group of groups) {
        const groupRows = [];
        let from = 0;

        for (let page = 0; page < MAX_PAGES_PER_GROUP; page++) {
            if (groupRows.length >= maxResults) break;
            if (requestsSent > 0 && delayMs > 0) {
                await sleep(delayMs);
            }
            requestsSent += 1;

            const url = buildEftsUrl({
                keywords,
                formParam: group.formParam,
                startDate,
                endDate,
                from,
            });

            try {
                const { data } = await fetchJsonWithRetry(url, {
                    userAgent: resolvedUa,
                    fetchImpl,
                    retryDelayMs,
                });
                if (!data || typeof data !== 'object' || !data.hits || !Array.isArray(data.hits.hits)) {
                    throw new Error('Unexpected SEC EFTS response payload (missing hits array)');
                }
                const hits = data.hits.hits;
                const total = Number(data.hits.total?.value ?? hits.length);
                if (page === 0 && Number.isFinite(total)) {
                    upstreamTotalHits += total;
                }
                if (hits.length === 0) break;

                for (const hit of hits) {
                    const row = normalizeEftsHit(hit, fetchedAt);
                    if (!row) continue;
                    if (!group.allowed.has(row.form)) continue;
                    groupRows.push(row);
                }

                from += hits.length;
                if (from >= total || hits.length < PAGE_SIZE) break;
            } catch (err) {
                const message = String(err?.message ?? err).slice(0, 200);
                errors.push({ formGroup: group.formParam, message });
                log.warning(`SEC EFTS query failed for forms=${group.formParam} (from=${from}): ${message}`);
                break;
            }
        }

        rows.push(...groupRows);
    }

    return { rows, errors, upstreamTotalHits };
}
