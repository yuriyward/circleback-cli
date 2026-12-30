# Current state

## What works

- Callers can list and read meetings, read transcripts, export Markdown, and download recordings. The CLI uses GET for the three Circleback API endpoints and fetches the signed recording URL without the API key or redirects. JSON output uses `schemaVersion: 1`. The synthetic tests check the Authorization header on API GETs and its absence on the recording GET. [Product contract](../../PRODUCT.md) · [API client](../../src/api.ts) · [CLI output](../../src/main.ts) · [List tests](../../src/__tests__/list.test.ts) · [Recording tests](../../src/__tests__/recordings.test.ts)
- `meetings list` returns one upstream page at a time by default. `--since` scans unordered pages, deduplicates by meeting ID, and returns meetings from local midnight, inclusive, newest first. Follow the cursor until `complete: true` and preserve the original time zone on each call. Tests follow a cursor within a page and across pages, resume a 101-meeting scan after the first 100, and check the effect of `--timezone` and `TZ`. [Listing](../../src/list.ts) · [List tests](../../src/__tests__/list.test.ts)
- `meetings read` includes notes and action items, with private notes available via `--private`. Transcript text uses `[m:ss]` or `[h:mm:ss]` speaker lines. The tests check the read output, the complete Markdown export, and that an empty transcript leaves the export directory empty. [Read tests](../../src/__tests__/reads.test.ts) · [Export tests](../../src/__tests__/export.test.ts)
- Markdown and recordings use meeting IDs in their filenames and are renamed into place after writing. A credential-holding proxy can keep a recording and return a receipt. The CLI reports `held: true` and `path: null` for that receipt. The tests cover a streamed recording, a valid and an invalid receipt, and failures for oversize and timeout. [File writes](../../src/files.ts) · [Recording downloads](../../src/recordings.ts) · [Recording tests](../../src/__tests__/recordings.test.ts)

Run `bun run check` to reproduce lint, format, type, test and duplicate-code checks. [Package scripts](../../package.json)

## Known pitfalls

- When the transcript for synthetic meeting `m1` is an empty array, `circleback-cli meetings export --id m1` exits 5 with `not_ready` before opening an output file. Run the same command later. An API error or a malformed transcript response goes through its own error path. [Readiness check](../../src/commands.ts) · [API client](../../src/api.ts) · [Export tests](../../src/__tests__/export.test.ts)
- A credential-holding proxy can return HTTP 504 with `{"error":{"code":"recording_timeout"}}`. After proxy-held receipts and the timeout override were added in `9266c85`, that response fell through to `api_error` and exit 1 because the pass-through table lacked `recording_timeout`. Commit `83bbf83` added the missing entry and a regression test for `recording_timeout` and exit 5. [Status classification](../../src/api.ts) · [Recording tests](../../src/__tests__/recordings.test.ts)
- A `--since` scan with a 201st upstream page fails with `api_error` before emitting a list. The code caps the scan at 200 pages. The cursor resumes by date and last returned meeting, and callers that supplied a time zone must repeat it because the cursor omits the zone. [Listing](../../src/list.ts)

## Decisions

- ADR-0001 limits access to read-only sync. The decision records broader API coverage and the upstream MCP interface as alternatives that would expose operations outside that job. [ADR-0001](../../knowledge/system/decisions/ADR-0001-read-only-access-get-requests-to-three-endpoints-a7e55391-c146-498d-b2ab-619e72479325.md)
- ADR-0002 uses stable meeting IDs because titles can change or collide. It keeps downloads separate so a slow or oversized recording cannot fail the text export. [ADR-0002](../../knowledge/system/decisions/ADR-0002-output-files-are-named-by-meeting-id-56a159d3-73d9-4f98-a046-f40f66cec11f.md)
- ADR-0003 uses `--timezone`, then `TZ`, then the system zone. A fixed zone would be wrong for other callers, and UTC can split a caller's local day. [ADR-0003](../../knowledge/system/decisions/ADR-0003-time-zone-from-the-flag-tz-or-the-system-57246d55-9d4c-464f-8c87-303309057418.md)

## Unproven

The ADRs record alternatives considered and the reasons they were rejected. The public history begins with a squashed release and contains no measured comparison of those alternatives or record that they were implemented. [Product changelog](../../PRODUCT.md) · [Experiment log](experiments.jsonl)

The available tests use synthetic responses and local files. They leave live API and credential proxy interoperability, the throughput of large recordings, and concurrent runs targeting the same output filename unverified. The public history contains no recordings or live run results for those cases. [Synthetic responses](../../src/__tests__/fixtures.ts) · [Recording tests](../../src/__tests__/recordings.test.ts) · [File writes](../../src/files.ts)
