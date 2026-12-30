import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_USER_AGENT, resolveUserAgent, sanitizeKeyword } from '../src/http.js';
import { buildEftsUrl, buildFormQueryGroups, normalizeEftsHit, parseDisplayName } from '../src/sources/sec_efts.js';
import { FREE_TIER_MAX_RECORDS, runPipeline } from '../src/pipeline.js';

function makeHit({ adsh, form, cik, displayName, fileDate = '2026-12-20', doc = 'primary_doc.xml', xsl = 'xslFormDX01', extra = {} }) {
    return {
        _id: `${adsh}:${doc}`,
        _source: {
            adsh,
            form,
            file_type: form,
            ciks: Array.isArray(cik) ? cik : [cik],
            display_names: Array.isArray(displayName) ? displayName : [displayName],
            file_date: fileDate,
            file_num: ['021-123456'],
            biz_locations: ['New York, NY'],
            biz_states: ['NY'],
            inc_states: ['DE'],
            items: ['06B'],
            sics: [],
            xsl,
            ...extra,
        },
    };
}

test('empty results and symbol-only keywords return zero leads and zero charges', async () => {
    const charges = [];
    const emptyRes = await runPipeline(
        { keywords: ['nonexistent-term'], forms: ['D', 'D/A'] },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ hits: { total: { value: 0 }, hits: [] } }) }),
            onCharge: async (eventName, count) => {
                charges.push({ eventName, count });
                return { eventChargeLimitReached: false };
            },
        },
    );
    assert.equal(emptyRes.totalFound, 0);
    assert.equal(emptyRes.totalReturned, 0);
    assert.equal(emptyRes.charges['filing-lead'], 0);
    assert.equal(charges.length, 0);

    const symbolRes = await runPipeline(
        { keywords: ['!!!', '$$$'] },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => {
                throw new Error('fetch should not be called for symbol-only keywords');
            },
            onCharge: async (eventName, count) => {
                charges.push({ eventName, count });
                return { eventChargeLimitReached: false };
            },
        },
    );
    assert.equal(symbolRes.totalFound, 0);
    assert.equal(symbolRes.totalReturned, 0);
    assert.equal(symbolRes.charges['filing-lead'], 0);
    assert.equal(symbolRes.errors.length, 1);
    assert.equal(symbolRes.errors[0].formGroup, 'input');
    assert.equal(charges.length, 0);
});

test('deduplicates hits by accessionNumber and form and sorts newest first', async () => {
    const dupA = makeHit({
        adsh: '0001000001-26-000001',
        form: 'D',
        cik: '0001000001',
        displayName: 'Alpha AI Fund LP  (CIK 0001000001)',
        fileDate: '2026-12-10',
    });
    const dupB = makeHit({
        adsh: '0001000001-26-000001',
        form: 'D',
        cik: '0009999999',
        displayName: 'Alpha AI Fund LP  (CIK 0009999999)',
        fileDate: '2026-12-10',
        doc: 'other_exhibit.xml',
    });
    const amendment = makeHit({
        adsh: '0001000001-26-000001',
        form: 'D/A',
        cik: '0001000001',
        displayName: 'Alpha AI Fund LP  (CIK 0001000001)',
        fileDate: '2026-12-18',
    });
    const newer = makeHit({
        adsh: '0001000002-26-000005',
        form: 'D',
        cik: '0001000002',
        displayName: 'Beta Robotics Inc  (CIK 0001000002)',
        fileDate: '2026-12-28',
    });

    const res = await runPipeline(
        { forms: ['D', 'D/A'], maxResults: 10 },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                json: async () => ({ hits: { total: { value: 4 }, hits: [dupA, dupB, amendment, newer] } }),
            }),
        },
    );

    assert.equal(res.totalFound, 3);
    assert.equal(res.totalReturned, 3);
    assert.equal(res.upstreamTotalHits, 4);
    assert.equal(res.results[0].accessionNumber, '0001000002-26-000005');
    assert.equal(res.results[1].form, 'D/A');
    assert.equal(res.results[2].form, 'D');
});

test('enforces free-tier cap of 20 leads when isPayingUser is false', async () => {
    const hits = Array.from({ length: 30 }, (_, i) => makeHit({
        adsh: `0002000000-26-${String(i + 1).padStart(6, '0')}`,
        form: 'D',
        cik: String(2000000 + i).padStart(10, '0'),
        displayName: `Startup ${i + 1} LLC  (CIK ${String(2000000 + i).padStart(10, '0')})`,
        fileDate: '2026-12-25',
    }));

    const charges = [];
    const freeRes = await runPipeline(
        { forms: ['D'], maxResults: 50 },
        {
            isPayingUser: false,
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ hits: { total: { value: 30 }, hits } }) }),
            onCharge: async (eventName, count) => {
                charges.push({ eventName, count });
                return { eventChargeLimitReached: false };
            },
        },
    );

    assert.equal(freeRes.totalFound, 30);
    assert.equal(freeRes.totalReturned, FREE_TIER_MAX_RECORDS);
    assert.equal(charges.length, FREE_TIER_MAX_RECORDS);
});

test('handles 503 outage with zero filing-lead charges and survives partial form-group outage', async () => {
    const charges = [];
    const outageRes = await runPipeline(
        { keywords: ['software'], forms: ['D'] },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => ({
                ok: false,
                status: 503,
                headers: new Headers(),
                text: async () => 'Service Unavailable',
            }),
            onCharge: async (eventName, count) => {
                charges.push({ eventName, count });
                return { eventChargeLimitReached: false };
            },
        },
    );
    assert.equal(outageRes.totalReturned, 0);
    assert.equal(outageRes.charges['filing-lead'], 0);
    assert.equal(charges.length, 0);
    assert.equal(outageRes.errors.length, 1);
    assert.match(outageRes.errors[0].message, /503/);

    const partialRes = await runPipeline(
        { forms: ['D', '4'] },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async (url) => {
                const formParam = new URL(url).searchParams.get('forms');
                if (formParam === '4') {
                    return { ok: false, status: 503, headers: new Headers(), text: async () => 'Down' };
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        hits: {
                            total: { value: 1 },
                            hits: [makeHit({
                                adsh: '0003000001-26-000001',
                                form: 'D',
                                cik: '0003000001',
                                displayName: 'Cloud Corp  (CIK 0003000001)',
                            })],
                        },
                    }),
                };
            },
        },
    );
    assert.equal(partialRes.totalReturned, 1);
    assert.equal(partialRes.byForm.D, 1);
    assert.equal(partialRes.errors.length, 1);
    assert.equal(partialRes.errors[0].formGroup, '4');
});

test('stops early when eventChargeLimitReached is returned', async () => {
    const hits = Array.from({ length: 5 }, (_, i) => makeHit({
        adsh: `0004000000-26-${String(i + 1).padStart(6, '0')}`,
        form: 'D',
        cik: String(4000000 + i).padStart(10, '0'),
        displayName: `Venture ${i + 1} LP  (CIK ${String(4000000 + i).padStart(10, '0')})`,
    }));

    const pushed = [];
    let chargeCount = 0;
    const res = await runPipeline(
        { forms: ['D'], maxResults: 5 },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ hits: { total: { value: 5 }, hits } }) }),
            onResult: async (row) => {
                pushed.push(row);
            },
            onCharge: async () => {
                chargeCount += 1;
                return { eventChargeLimitReached: chargeCount === 2 };
            },
        },
    );

    assert.equal(res.stoppedEarly, true);
    assert.equal(res.totalFound, 5);
    assert.equal(res.totalReturned, 2);
    assert.equal(pushed.length, 2);
    assert.equal(res.charges['filing-lead'], 2);
});

test('preserves Unicode keywords and strips unsafe symbols', () => {
    const terms = ['Stra\u00dfenbau', '\u00e9nergie', '\u03b5\u03bd\u03ad\u03c1\u03b3\u03b5\u03b9\u03b1', 'AI" OR'];
    const cleaned = terms.map(sanitizeKeyword);
    assert.deepEqual(cleaned, ['Stra\u00dfenbau', '\u00e9nergie', '\u03b5\u03bd\u03ad\u03c1\u03b3\u03b5\u03b9\u03b1', 'AI OR']);

    const url = buildEftsUrl({
        keywords: cleaned.slice(0, 3),
        formParam: 'D',
        startDate: '2026-12-01',
        endDate: '2026-12-30',
    });
    const qParam = new URL(url).searchParams.get('q');
    assert.match(qParam, /Stra\u00dfenbau/);
    assert.match(qParam, /\u00e9nergie/);
    assert.match(qParam, /\u03b5\u03bd\u03ad\u03c1\u03b3\u03b5\u03b9\u03b1/);
});

test('filters forms strictly client-side and parses Form 4 issuer, ticker, and User-Agent safely', async () => {
    const groups = buildFormQueryGroups(['D', 'D/A', '4']);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].formParam, 'D');
    assert.deepEqual([...groups[0].allowed], ['D', 'D/A']);
    assert.equal(groups[1].formParam, '4');

    const res = await runPipeline(
        { forms: ['D'], maxResults: 10 },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    hits: {
                        total: { value: 2 },
                        hits: [
                            makeHit({ adsh: '0005000001-26-000001', form: 'D/A', cik: '0005000001', displayName: 'Filtered Out LLC  (CIK 0005000001)' }),
                            makeHit({ adsh: '0005000002-26-000001', form: 'D', cik: '0005000002', displayName: 'Kept Inc  (CIK 0005000002)' }),
                        ],
                    },
                }),
            }),
        },
    );
    assert.equal(res.totalReturned, 1);
    assert.equal(res.results[0].form, 'D');

    const f4 = normalizeEftsHit({
        _id: '0001784996-26-000125:wk-form4_1797556875.xml',
        _source: {
            adsh: '0001784996-26-000125',
            form: '4',
            file_type: '4',
            ciks: ['0001784996', '0001528396'],
            display_names: [
                'Example Executive  (CIK 0001784996)',
                'Example Software, Inc.  (EXSW)  (CIK 0001528396)',
            ],
            file_date: '2026-12-17',
            period_ending: '2026-12-17',
            file_num: ['001-35394'],
            biz_locations: ['', 'San Mateo, CA'],
            biz_states: ['CA'],
            inc_states: ['', 'DE'],
            sics: ['7372'],
            items: [],
            xsl: 'xslF345X06',
        },
    });
    assert.equal(f4.form, '4');
    assert.equal(f4.cik, '0001528396');
    assert.equal(f4.entityName, 'Example Software, Inc.');
    assert.equal(f4.issuerName, 'Example Software, Inc.');
    assert.equal(f4.reportingOwnerName, 'Example Executive');
    assert.equal(f4.ticker, 'EXSW');
    assert.equal(f4.businessLocation, 'San Mateo, CA');
    assert.equal(f4.incorporationState, 'DE');
    assert.match(f4.filingUrl, /\/data\/1528396\/000178499626000125\/xslF345X06\/wk-form4_1797556875\.xml$/);

    assert.deepEqual(parseDisplayName('Fund LP  (CIK 0001952621)', false), {
        name: 'Fund LP',
        ticker: null,
        cik: '0001952621',
    });
    assert.equal(resolveUserAgent(''), DEFAULT_USER_AGENT);
    assert.equal(resolveUserAgent('MyApp/1.0\r\nX-Evil: 1'), 'MyApp/1.0 X-Evil: 1');
    assert.equal(resolveUserAgent('Bot/1.0 \u2603 caf\u00e9'), 'Bot/1.0 caf');
    assert.equal(resolveUserAgent('\u2603\u2764'), DEFAULT_USER_AGENT);
});

test('throws on 404, 403, and non-JSON responses instead of returning empty success', async () => {
    for (const [status, contentType, body, pattern] of [
        [404, 'text/plain', 'Not Found', /HTTP 404/],
        [403, 'text/html', 'Blocked', /HTTP 403/],
        [200, 'text/html', '<html>waf</html>', /Non-JSON response/],
    ]) {
        const res = await runPipeline(
            { forms: ['D'] },
            {
                retryDelayMs: 0,
                delayMs: 0,
                fetchImpl: async () => ({
                    ok: status >= 200 && status < 300,
                    status,
                    headers: new Headers({ 'content-type': contentType }),
                    text: async () => body,
                    json: async () => ({}),
                }),
            },
        );
        assert.equal(res.totalReturned, 0);
        assert.equal(res.charges['filing-lead'], 0);
        assert.equal(res.errors.length, 1);
        assert.match(res.errors[0].message, pattern);
    }
});

test('respects chargedCount=0 when eventChargeLimitReached is true without pushing uncharged row', async () => {
    const hits = Array.from({ length: 4 }, (_, i) => makeHit({
        adsh: `0006000000-26-${String(i + 1).padStart(6, '0')}`,
        form: 'D',
        cik: String(6000000 + i).padStart(10, '0'),
        displayName: `Limit Co ${i + 1} LLC  (CIK ${String(6000000 + i).padStart(10, '0')})`,
    }));

    const pushed = [];
    let calls = 0;
    const res = await runPipeline(
        { forms: ['D'], maxResults: 4 },
        {
            retryDelayMs: 0,
            delayMs: 0,
            fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ hits: { total: { value: 4 }, hits } }) }),
            onResult: async (row) => {
                pushed.push(row);
            },
            onCharge: async () => {
                calls += 1;
                if (calls === 2) {
                    return { chargedCount: 0, eventChargeLimitReached: true };
                }
                return { chargedCount: 1, eventChargeLimitReached: false };
            },
        },
    );

    assert.equal(res.stoppedEarly, true);
    assert.equal(pushed.length, 1);
    assert.equal(res.totalReturned, 1);
    assert.equal(res.charges['filing-lead'], 1);
});
