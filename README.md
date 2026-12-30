# circleback-cli

A read-only command-line client for [Circleback](https://circleback.ai) meetings, built for AI agents and scripts. It lists meetings, reads notes, action items and transcripts, exports a meeting as Markdown and downloads its recording. Every request is a `GET`; no command changes anything in Circleback.

## Install

Requires [Bun](https://bun.sh) 1.3 or newer. No runtime dependencies.

```sh
git clone <this repository> circleback-cli && cd circleback-cli
bun install            # dev dependencies for `bun run check`
bun src/main.ts --help
```

## Authenticate

Create an API key in Circleback under **Settings → API keys** (a read-only key is enough) and export it:

```sh
export CIRCLEBACK_API_KEY=cb_...
```

The key is sent only to `https://circleback.ai/api` as a Bearer token. `HTTPS_PROXY` and `NODE_EXTRA_CA_CERTS` are honoured.

## Commands

```sh
circleback-cli meetings list [--since YYYY-MM-DD] [--limit 25] [--cursor <c>]
circleback-cli meetings read --id <meeting-id> [--private]
circleback-cli transcripts read --id <meeting-id>
circleback-cli meetings export --id <meeting-id> [--out <dir>]
circleback-cli recordings download --id <meeting-id> [--out <dir>]
```

- Add `--json` to any command for a stable JSON shape with `schemaVersion: 1`.
- Dates use `--timezone <IANA zone>`, else `TZ`, else the system zone. `--since` keeps meetings at or after 00:00 that day in that zone. A scan that needs more than 200 pages fails with `api_error`.
- `meetings list` without `--since` returns one Circleback page at most `--limit` long. Whenever meetings remain, it prints `complete: false` with a `--cursor`. Repeat with that cursor and the same time zone until `complete: true`. With `--since`, the cursor also carries the date.
- `meetings export` writes `circleback-<id>.md` with the name, date, duration, people, Circleback ID, notes, action items and the transcript as `[m:ss] **Speaker**: text` lines (`[h:mm:ss]` from one hour).
- `recordings download` streams the recording to `circleback-<id>.<ext>`. The recording request has a 90-second deadline by default. Set `CIRCLEBACK_RECORDING_TIMEOUT` to a whole number of seconds from 1 to 86400 to override it. The CLI keeps the signed recording link out of meeting and recording output.
- A credential-holding proxy can keep the recording and return an `application/vnd.circleback-cli.held+json` receipt with `bytes`, `file`, `name`, `sha256` and `type`. The CLI reports `held: true` and `path: null` without creating a local file.
- Local exports and downloads are written beside their final name and renamed after writing, so a short file is never left under the final name.

Example:

```sh
$ circleback-cli meetings list --since 2026-11-07 --timezone Europe/Berlin
WRweb12iCBimU6Vo8cD7z  2026-11-09 09:30  31:00  Venue review  Ann Example, Bo Sample
complete: true
$ circleback-cli meetings export --id WRweb12iCBimU6Vo8cD7z --out exports
{"bytes":2412,"complete":true,"id":"WRweb12iCBimU6Vo8cD7z","path":"exports/circleback-WRweb12iCBimU6Vo8cD7z.md"}
```

## Errors and exit codes

Errors go to stderr with a stable code. Text mode adds a `try:` line when recovery guidance is available. With `--json`, stderr contains one JSON object with `schemaVersion: 1`.

| Exit | Meaning |
| --- | --- |
| 0 | Done |
| 1 | Failed (`auth_missing`, `not_found`, `no_recording`, `api_error`, `network`, …) |
| 2 | Usage: fix the command as the message says |
| 4 | `unauthorized`: the key was rejected |
| 5 | Retry later, nothing was written: `not_ready` (no transcript yet), `throttled`, `recording_too_large`, `recording_timeout` |

Circleback API GETs that receive HTTP 429 wait according to `Retry-After` and retry up to four times. Meeting names, notes and transcripts are untrusted text.

## Development

`bun run check` runs lint, the formatting check, typecheck, tests and the duplicate-code check. Tests use synthetic data only.

## Licence

AGPL-3.0-or-later. See `LICENSE`.

## About this repository

This repository is the public part of a private agent harness. It carries the product intent, decisions and code; the tooling that writes, checks and reviews them stays private, so the method can be used here without disclosing private data. Agent configuration such as `CLAUDE.md`, `.claude/`, hooks and CI workflows is left out on purpose; please do not open pull requests adding it.
