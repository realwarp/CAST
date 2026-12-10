# CAST — Development Guide

How to set up, run, test and contribute to CAST.

## Requirements

- [Bun](https://bun.sh) ≥ 1.1 (installs dependencies, runs scripts and tests)
- Node ≥ 22 (server runs Node-compatible code; Bun also works)
- Windows, macOS or Linux (developed and verified on Windows 11)

No external database, no cloud services, no API keys are required for the core
deterministic workflow.

## Repository layout

```
CAST/
├── apps/
│   ├── web/            # React SPA (Vite + Tailwind)
│   └── server/         # Typed HTTP API + orchestration
├── packages/
│   ├── shared/         # Cross-cutting types + Zod schemas (coverage model, scan lifecycle, finding model)
│   ├── core/           # Domain logic: deliveries, requirements, persistence (SQLite), audit
│   ├── inspectors/     # Deterministic inspectors: PDF (pdfjs-dist + lexical scan), OOXML, images
│   ├── archive/        # Strict ZIP handling with hard limits (traversal, bombs, encrypted entries)
│   ├── release-engine/ # Pure deterministic release-decision engine (policy v1.0.0, no I/O)
│   ├── intelligence/   # Pure deterministic package-level analysis (16 checks, no I/O, no AI)
│   ├── release-record/ # Pure inspection-record builder (JSON manifest + HTML report) and standalone verify.mjs
│   └── synth/          # Programmatic synthetic test documents (PDF/OOXML/image/ZIP), built in code
├── scripts/            # start.mjs: one-port production start
├── docs/               # Architecture, decisions, development, security, inspection rules, review records, HANDOFF.md
└── README.md
```

Packages communicate through explicit typed interfaces — there is no hidden global
state, and no inspector reaches into another inspector. There is no `ai` package
(the AI layer was never built); see `ARCHITECTURE.md`.
The release engine and the package intelligence layer depend only on
`@cast/shared` and never on React, HTTP, SQLite or AI.

## Commands

```sh
bun install            # install dependencies (repo root)
bun run dev            # start API server + web dev server together
bun run build          # production build (typecheck + bundle web + compile server)
bun run typecheck      # tsc --noEmit across the workspace
bun run test           # full test suite (bun test)
bun run lint           # runs each workspace's lint script; none is configured, so it only prints "no lint configured"
```

Individual packages can be worked on directly:

```sh
cd apps/server && bun run dev
cd apps/web && bun run dev
```

## Running the app locally

`bun run dev` starts both processes: the API server on `127.0.0.1:4318` and
the Vite dev server on `http://localhost:5183`. The web dev server proxies
`/api` to the API server, so there is no CORS and the SPA is always served
through Vite (HMR included).

- API only: `bun run dev:server` (default port 4318, binds `127.0.0.1`)
- Web only: `bun run dev:web` (Vite, port 5183; expects the API on 4318)
- One-port run of the built product: `bun run build` then `bun run start` (web and API on `http://127.0.0.1:4318`)
- Production bundle: `bun run build` → static files in `apps/web/dist/`
  (fonts bundled; `bun run start` serves it)

Notes:

- Vite binds `localhost` (IPv6 `::1`); probe it as `http://localhost:5183`,
  not `127.0.0.1:5183`.
- Web unit tests (pure display functions) live at `apps/web/src/*.test.ts`
  and run together with everything else under the root `bun test`.
- Uploads are streamed and byte-counted; a file that exceeds a limit aborts
  the rest of the multipart request and returns an error while
  already-ingested files stay stored (documented in `SECURITY.md`).

## Environment variables

All optional; CAST works fully offline without them.

| Variable | Default | Purpose |
|---|---|---|
| `CAST_DATA_DIR` | `<repo>/.cast-data` | Data directory (SQLite database and stored files) |
| `CAST_PORT` | `4318` | Port of the API (and of the web app under `bun run start`) |
| `CAST_HOST` | `127.0.0.1` | Address to listen on. Only loopback is accepted in every start mode; anything else stops the server at start |
| `CAST_MAX_FILE_MB` | `64` | Largest single upload, in MB. Scan memory is about 25x the file size (see `GAP-ANALYSIS.md` G5), so raise it only with the RAM to match |
| `CAST_MAX_FILES_PER_DELIVERY` | `500` | Most files in one delivery |
| `CAST_MAX_PACKAGE_MB` | `2048` | Most stored bytes in one delivery |
| `CAST_WEB_DIR` | unset | Folder with the built web app to serve next to the API. `bun run start` sets it to `apps/web/dist` |
| `CAST_API_URL` | `http://127.0.0.1:4318` | Dev only: where the Vite dev server proxies `/api` |

There is no AI feature and no `ai` package; no network access is used.

## Tests

- The suite runs with `bun test` from the repo root (740 tests / 10194 expect
  calls across 52 files, 0 fail, at HEAD `6981e0d`, 2026-12-11). Unit tests live next to the code
  (`packages/**/*.test.ts`, `apps/server/src/*.test.ts`, `apps/web/src/*.test.ts`).
- `packages/synth` builds the synthetic PDF/OOXML/image/ZIP fixtures used by the
  tests programmatically — fixtures are code, never hand-edited binary blobs. The
  Phase 4 package scenarios (`packages/synth/src/scenarios.ts`) are also built in
  code: consistent, client mismatch, conflicting deadlines, competing finals,
  duplicate content, unexpected/unmapped file, encrypted gap, false-positive traps
  and a large package.
- There is no `tests/` directory yet; the server's HTTP integration tests
  (`apps/server/src/http.test.ts`) exercise the API in-process via `node:http`.
- Web tests cover pure display functions (`apps/web/src/format.test.ts`); the
  UI is verified with `bun run --filter 'cast-web' typecheck` and `bun run build`,
  plus end-to-end browser passes with Playwright/system Chrome
  (`apps/web/e2e/full-journey.mjs`, `apps/web/e2e/release-record.journey.mjs`; see
  `docs/FINAL-QA.md`, `docs/PHASE5-VERIFICATION.md` and earlier phase records for
  results and limits). They are scripts, not part of `bun test`. The cross-browser
  journey and axe runs (Chrome, Edge, Firefox, WebKit) are in
  `docs/R6-BROWSER-A11Y-VERIFICATION.md`; its scripts are under `docs/verification-r6/`.
- Run `bun run typecheck` before committing anything: it typechecks all
  ten workspaces (strict, `noUncheckedIndexedAccess`).

## Conventions

- Strict TypeScript (`strict: true`); no `any` in exported APIs.
- Every external input (HTTP body, uploaded file) is validated with Zod.
- Findings are never invented to make a dashboard look busy; if a check cannot run, the
  limitation is recorded explicitly.
- Package-level checks are declared in `PACKAGE_CHECKS` and registered in
  `PACKAGE_RULE_LIST`. Adding, removing or re-scoping one requires tests and an
  update to `docs/PACKAGE_INTELLIGENCE_RULES.md` in the same commit; no package rule
  may acquire blocking power without a documented security decision.
- A release decision is never silently reused: any mutation of the delivery
  invalidates it and the operator must re-evaluate. See `RELEASE_POLICY.md`.
- Prefer small modules with explicit error handling over deep abstractions.
