# SEC Form D Fundraising & Form 4 Insider Leads (EDGAR EFTS)

Fetch live **SEC Form D / D/A private placement fundraising filings** and **Form 4 insider transaction reports** directly from the official **SEC EDGAR Full-Text Search (EFTS)** API in one normalized API or MCP call.

Zero headless browser overhead. Zero proxy fees. Zero `filing-lead` charges on empty searches or source errors (Apify's `$0.00005` actor-start fee applies once per run).

## Official Data Source

- **SEC EDGAR EFTS (`efts.sec.gov/LATEST/search-index`)** -- Official U.S. Securities and Exchange Commission full-text search index returning real-time filing metadata, CIKs, entity/issuer names, tickers (Form 4), reporting insiders (Form 4), locations, Rule 506 exemption items, accession numbers, and direct SEC archive URLs.
- Queries respect SEC Fair-Access guidelines with a descriptive `User-Agent` header (configurable via optional `userAgent` input), request pacing, timeout controls, and retry handling for transient HTTP 429 / 5xx responses.
- Form filtering quirk handled automatically: SEC EFTS drops `D` filings when `forms=D,D/A` is sent together, so the Actor queries `forms=D` and applies strict client-side form filtering to match your requested `forms` exactly.

## Transparent Pay-Per-Event Pricing

| Event | Price (USD) | When Charged |
| :--- | :--- | :--- |
| `apify-actor-start` | `$0.00005` | Once per run start (minimum 1 event per GB of memory, default 128-512 MB) |
| `filing-lead` (Primary) | `$0.01` | Per normalized and deduplicated SEC Form D, D/A, or Form 4 lead written to the dataset (zero `filing-lead` charge on empty searches or source errors) |

## Copy-Paste Input Example

```json
{
  "keywords": ["AI", "software"],
  "forms": ["D", "D/A"],
  "daysBack": 14,
  "maxResults": 20
}
```

### Input Fields

- `keywords` (`string[]`, default `[]`): Optional search terms (Unicode-safe; symbol-only keywords are rejected with zero lead charges). Leave empty to retrieve the newest filings in the lookback window.
- `forms` (`string[]`, default `["D", "D/A"]`): Allowed values are `"D"`, `"D/A"`, and `"4"`.
- `daysBack` (`integer`, 1-365, default `14`): Calendar day lookback window for SEC filing dates.
- `maxResults` (`integer`, 1-100, default `20`): Maximum deduplicated leads returned per run.
- `userAgent` (`string`, optional): Custom `User-Agent` header override for SEC Fair-Access compliance. Leave blank to use the built-in default.

## Sample Output Record (Live Run)

```json
{
  "form": "D/A",
  "accessionNumber": "0002145482-26-000003",
  "fileNumber": "021-592647",
  "cik": "0002145482",
  "entityName": "Shrink Software LLC",
  "issuerName": "Shrink Software LLC",
  "reportingOwnerName": null,
  "ticker": null,
  "fileDate": "2026-12-22",
  "periodEnding": null,
  "businessLocation": "Grand Rapids, MI",
  "businessState": "MI",
  "incorporationState": "MI",
  "items": [
    "06B"
  ],
  "sicCodes": [],
  "filingUrl": "https://www.sec.gov/Archives/edgar/data/2145482/000214548226000003/xslFormDX01/primary_doc.xml",
  "edgarIndexUrl": "https://www.sec.gov/Archives/edgar/data/2145482/000214548226000003/0002145482-26-000003-index.htm",
  "fetchedAt": "2026-12-30T16:25:25.946Z"
}
```

Each run also stores a `SUMMARY` key-value record containing `upstreamTotalHits`, `totalFound`, `totalReturned`, `byForm`, `errors`, `charges`, `stoppedEarly`, and `completedAt`. If errors occur and zero leads are returned, the run fails cleanly with diagnostic details instead of reporting an empty success.

## AI Agent & MCP Usage

Designed for **Limited permissions** and a `128-512 MB` memory footprint, this Actor integrates cleanly with Claude, ChatGPT, n8n, Make, and the **Apify MCP Server**. Every lead includes a canonical `accessionNumber`, `cik`, `filingUrl`, `edgarIndexUrl`, and ISO `fetchedAt` timestamp ready for downstream enrichment or automated outreach pipelines.

## Free-Plan Handling

Runs executed on Apify's Free plan cap cleanly at **20 leads per run** without errors, and runs stop early if `eventChargeLimitReached` is signaled by the platform.

## Disclaimer

This tool aggregates public SEC EDGAR filing metadata for research, fundraising monitoring, and sales intelligence. It does not provide legal, tax, or investment advice. Always verify offering details directly in the linked official SEC filing before taking action.

## Apify MCP Server Config

```json
{
  "mcpServers": {
    "apify": {
      "url": "https://mcp.apify.com/?actors=straightforward_quicklime_xfp/sec-form-d-leads",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

## Related B2B Compliance & Intelligence Actors

| Actor | Best For | Primary Price |
| :--- | :--- | :--- |
| [B2B Entity & Counterparty Intelligence](https://apify.com/straightforward_quicklime_xfp/b2b-entity-intel) | GLEIF LEI + SEC EDGAR + USAspending + OpenFDA KYB dossier | `$0.025` / entity |
| [Global Sanctions Screener](https://apify.com/straightforward_quicklime_xfp/global-sanctions-screener) | OFAC SDN, Non-SDN, UN & UK FCDO watchlist screening | `$0.015` / check |
| [US Bank Risk & Failure Intelligence](https://apify.com/straightforward_quicklime_xfp/us-bank-risk-intel) | FDIC BankFind financials, failures, GLEIF & SEC holding-co checks | `$0.02` / bank |
| [EU, UK & US Public Tenders & Federal Contracts](https://apify.com/straightforward_quicklime_xfp/eu-us-tender-intel) | EU TED v3, UK OCDS 1.1 & US federal procurement search | `$0.005` / record |
| [SEC Form D Fundraising & Form 4 Insider Leads](https://apify.com/straightforward_quicklime_xfp/sec-form-d-leads) | Live private-placement fundraising & insider transaction leads | `$0.01` / lead |
