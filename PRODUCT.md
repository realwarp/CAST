# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Monorepo (Bun workspaces): `apps/server` — Node-compatible HTTP API (node:http, SQLite, no framework); `apps/web` — React SPA (Vite + Tailwind); `packages/shared` (contracts), `packages/core` (storage/repo), later `packages/archive` and `packages/inspectors`. Local-first: server binds 127.0.0.1, data in a local directory. No accounts, no cloud, no auth.

## Users

A solo operator — freelancer or consultant — who receives deliverables from contractors and studios and must decide: accept, fix, or reject, before releasing the work to their own client. Single user at a time, on their own workstation, usually during a deadline crunch.

## Product Purpose

CAST verifies that a project delivery matches what was agreed, before it ships. It ingests a delivered package (files or ZIP), inspects every file deterministically, checks the package against the brief and requirements, flags risks (missing deliverables, conflicting versions, hidden data, metadata leaks, duplicates), and produces a defensible release decision — READY / NEEDS REVIEW / BLOCKED — with evidence for every claim. Success: the operator can say "this handoff is complete and clean" (or name exactly what's wrong) in minutes instead of hours.

## Positioning

Evidence-backed verification, not vibes. Every finding is either verified (deterministic parsers, cited byte/entry/text evidence) or explicitly marked inferred (AI interpretation that must cite evidence and stay schema-validated). The release state comes from explainable rules, never a model's opinion. Neighboring tools either only checksum files or only summarize content; CAST connects brief → requirements → files → findings → decision with a full audit trail.

## Operating Context

Workflow: create a delivery (name, recipient, paste the brief, list restricted terms) → define requirements (expected deliverables) → import the delivered files → run the scan → review findings (resolve / dismiss / accept exception) → read the release state → export the SHA-256 manifest and report (JSON + HTML) for the client. Inputs are ordinary creative-studio files: PDF, DOCX, XLSX, PPTX, images, ZIPs — including adversarial ones (malformed, renamed, hidden content). All processing is local; original files are never uploaded unless the user explicitly enables external AI.

## Capabilities and Constraints

- Deterministic inspection layer with a common inspector interface; parsers never claim certainty they don't have.
- AI layer is optional (OpenAI-compatible, local-first), only interprets/connects/explains, output marked `inferred` and evidence-grounded; prompt-injection hardened; disabled-by-default.
- Archive safety: ZIP bombs, path traversal, malicious filenames, depth/count/size limits; imported files are never executed.
- Findings are normalized (severity, confidence, category, evidence, review-required), resolvable/dismissible with an audit trail; critical findings cannot silently disappear.
- Release states derived by explicit rules only.
- Demo delivery `ACME_BRANDING_FINAL.zip` generated programmatically from fixtures with real planted conditions.
- MVP scope: no auth, no multi-user, no deployment. Local-only by default.

## Brand Commitments

- Name: CAST. Tagline: "Shape the handoff." Part of the WARP ecosystem (sibling product: FLUX, Idea→Code; CAST owns Work→Delivery). The WARP name itself does not appear in the UI.
- Identity: typography-led; deep charcoal ground, warm white type, a single restrained accent used sparingly for meaning (state and emphasis), never decoration.
- Copy voice: plain and direct — short, factual sentences a non-technical reviewer trusts.
- Desktop-first: great at 1280px+, usable to ~900px; no phone layout.

## Evidence on Hand

- User's product brief (conversation, summarized in docs/ARCHITECTURE.md, docs/DECISIONS.md, docs/SECURITY.md).
- WARP brand reference: `<LOCAL_WORKSPACE>\Warp Brand Theme and Naming System.md` (philosophy reference only; CAST identity must stand alone).
- Demo fixture plan: ACME branding package (Brand_Guidelines.pptx, Pricing.xlsx, Proposal_v2.pdf, Logo_Final.png, missing Typography_Guide.pdf) — to be generated programmatically; no findings hardcoded.
- No logos, no marketing copy, no customer evidence exists yet. Do not fabricate any.

## Product Principles

1. Never bluff: every claim is verified or explicitly marked inferred, with cited evidence.
2. The reviewer stays in command: AI explains, rules decide, humans resolve.
3. Nothing vanishes silently: audit trail for every decision, critical findings can't disappear.
4. Local-first and private by default; external services are opt-in and disclosed.
5. Speed of verdict: the operator should reach a defensible release decision in minutes.

## Accessibility & Inclusion

Web-standard keyboard navigation, visible focus states, semantic HTML, AA contrast on the dark ground. No product-specific assistive requirement established yet.
