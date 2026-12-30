import assert from 'node:assert/strict';
import test from 'node:test';
import { runPipeline } from '../src/pipeline.js';

test('live smoke test pulls real SEC Form D filings from EDGAR EFTS', async () => {
    const summary = await runPipeline({
        keywords: ['software'],
        forms: ['D'],
        daysBack: 60,
        maxResults: 5,
    });

    assert.ok(
        summary.totalReturned >= 1,
        `Expected >= 1 live SEC Form D filing, got ${summary.totalReturned} (errors=${JSON.stringify(summary.errors)})`,
    );
    for (const row of summary.results) {
        assert.equal(row.form, 'D');
        assert.ok(row.accessionNumber, 'accessionNumber is required');
        assert.ok(row.cik, 'cik is required');
        assert.ok(row.entityName, 'entityName is required');
        assert.ok(row.fileDate, 'fileDate is required');
        assert.ok(
            row.filingUrl.startsWith('https://www.sec.gov/Archives/edgar/data/'),
            `Unexpected filingUrl: ${row.filingUrl}`,
        );
        assert.ok(
            row.edgarIndexUrl.startsWith('https://www.sec.gov/Archives/edgar/data/'),
            `Unexpected edgarIndexUrl: ${row.edgarIndexUrl}`,
        );
        assert.ok(row.fetchedAt, 'fetchedAt is required');
    }
});
