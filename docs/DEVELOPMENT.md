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
│   └── synth/          # Programmatic synthetic test documents (PDF/OOXML/image/ZIP), built in code
├── docs/               # Architecture, decisions, development, security, inspection rules, review records
└── README.md
```

Packages communicate through explicit typed interfaces — there is no hidden global
state, and no inspector reaches into another inspector. Packages not yet present
(`ai`, `reports`) are intentionally absent; see `ARCHITECTURE.md`.
The release engine and the package intelligence layer depend only on
`@cast/shared` and never on React, HTTP, SQLite or AI.

## Commands

```sh
bun install            # install dependencies (repo root)
bun run dev            # start API server + web dev server together
bun run build          # production build (typecheck + bundle web + compile server)
bun run typecheck      # tsc --noEmit across the workspace
bun run test           # full test suite (bun test)
bun run lint           # lint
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
- Production bundle: `bun run build` → static files in `apps/web/dist/`
  (fonts bundled; serve with any static server next to the API)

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

| Variable | Purpose |
|---|---|
| `CAST_DATA_DIR` | Override local data directory (default: `<repo>/.cast-data`) |
| `CAST_PORT` | API port (default: `4318`) |
| `CAST_AI_BASE_URL` | OpenAI-compatible endpoint, e.g. `http://localhost:11434/v1` |
| `CAST_AI_MODEL` | Model id, e.g. `qwen2.5:7b` |
| `CAST_AI_API_KEY` | Key value (or the name of an env var holding it — see `ai` package) |
| `CAST_AI_ENABLED` | `true` to enable AI features explicitly |

**Never** commit real API keys. CAST stores environment variable *names*, not values.

## Tests

- The suite runs with `bun test` from the repo root (573 tests / 1971 expect
  calls across 34 files as of 2026-11-16). Unit tests live next to the code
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
  plus an end-to-end browser pass with Playwright/system Chrome (see
  `docs/PHASE3-VERIFICATION.md` and `docs/PHASE4-VERIFICATION.md` for the records
  and their limits).
- Run `bun run typecheck` before committing anything: it typechecks all
  nine workspaces (strict, `noUncheckedIndexedAccess`).
- AI (when it lands) will use a fake provider in tests; there must be no network
  access in tests.

## Conventions

- Strict TypeScript (`strict: true`); no `any` in exported APIs.
- Every external input (HTTP body, uploaded file, AI response) is validated with Zod.
- Findings are never invented to make a dashboard look busy; if a check cannot run, the
  limitation is recorded explicitly.
- Package-level checks are declared in `PACKAGE_CHECKS` and registered in
  `PACKAGE_RULE_LIST`. Adding, removing or re-scoping one requires tests and an
  update to `docs/PACKAGE_INTELLIGENCE_RULES.md` in the same commit; no package rule
  may acquire blocking power without a documented security decision.
- A release decision is never silently reused: any mutation of the delivery
  invalidates it and the operator must re-evaluate. See `RELEASE_POLICY.md`.
- Prefer small modules with explicit error handling over deep abstractions.
