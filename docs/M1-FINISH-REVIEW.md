# M1 finish review — record

**Date:** 2026-11-11 · **Reviewer:** fresh-context finish reviewer (impeccable skill,
finish step) · **Surface:** `apps/web` (M1 scope)

## Verdict: SHIP

All five direction-contract blocks PASS. Measured restraint holds (palette is
exactly the token system; accent 0.35–1.19% of pixels; verdict colors only in
chips/badges; every token pair passes WCAG AA, worst 5.87:1). Honesty holds
everywhere it was at risk ("Not evaluated" vs "Not scanned yet" verdicts,
teaching stubs, demo-labeled seeded data produced through the real API). Craft
floor met (skip link first, one h1 per screen, real table semantics, measured
accent focus ring, named buttons, all server content rendered as React text).

Detector: `detect.mjs --json apps/web/src` → `[]`. Tests: 119 pass.
Typecheck: green in all four packages. Production build: green, direction
contract survives in `dist/index.html`.

## Contract audit

| Block | Result | Evidence |
|---|---|---|
| THESIS | PASS | No hero metrics, icon grids, or glow; the only gradient is the functional skeleton sweep; verdict rendered as operator state, never decorated |
| OWN-WORLD | PASS | Pixel census: top colors are exactly the charcoal/ink ramp; Archivo weight-led + Fragment Mono measurement; brass ≤1.19%; verdict greens/reds confined to chips/badges |
| STORY | PASS (M1) | Overview lands on attention-ranked reality; workspace carries brief → requirements → import → hash → audit, each fact measured, nothing faked |
| FIRST VIEWPORT | PASS | a11y tree: skip link, "Primary" nav, Overview h1, brass `btn-primary` "New delivery" top right |
| FORM | PASS | Left rail + single column; no overflow (x=1239/1087 on every screen); rail collapse + form breakpoints in code (no 900px capture taken — see findings) |

## Findings (all minor/taste; none material — batched for Phase 2)

1. **minor — a11y, destructive confirm:** "Delete delivery" swaps in the confirm
   row but keyboard focus falls to `body` and nothing announces the change
   (`DeliveryWorkspace.tsx` header action row). *Fix in Phase 2: move focus to
   "Delete permanently" (or wrap the confirm row in `role="status"`).*
2. **minor — restraint inversion:** empty Overview/Deliveries show two brass
   primaries ("New delivery" header + "Create your first delivery" empty
   state), making the emptiest screens the accent peak (1.19% vs 0.35%
   populated). *Fix in Phase 2: one brass primary per screen — demote the
   header action to secondary while the list is empty.*
3. **minor — fourth chroma:** an info blue (`#7ba7c4`, `chip-info`) is used for
   non-verdict state chips ("must include", "demo", "Inspecting") but was not
   named in the contract's OWN-WORLD enumeration. *Disposition: accepted and
   recorded as ground truth in DESIGN.md (semantic state vocabulary under
   Operate); not removed.*
4. **minor — link vocabulary:** Findings renders inline links accent + always
   underline while tables elsewhere use ink + accent-on-hover. *Fix in Phase 2:
   unify (ink + accent-hover) across the app.*
5. **minor — a11y, copy feedback:** SHA-256 "copied" feedback is visual-only
   (no live region) and clipboard failure produces no feedback at all. *Fix in
   Phase 2: small `role="status"` beside the hash button; inline note on
   clipboard-write failure.*
6. **taste — wayfinding:** the Findings stub's "Imported deliveries: …" nudge
   implies deliveries are on a path to findings, but M1 has no inspect
   affordance yet. *Disposition: honest as written (makes no false claim);
   revisit copy when inspection lands in Phase 2.*

## Evidence

Inspection packet: pixel audits (exact color censuses, WCAG contrast table,
accent-share, overflow checks), accessibility-tree captures, focus-ring diff
measurements, round-2 assertion checks — indexed in
`%TEMP%\opencode\cast-visual\EVIDENCE.md` at review time.

---

## Addendum — Phase 2 finish (2026-11-12)

Tests: **310 pass / 0 fail** (`bun test`, 16 files, 1073 expect calls); typecheck green
in all seven workspaces; web typecheck green after the Checkpoint D integration.
This supersedes the "119 pass" figure recorded above, which was the M1-day count.

Disposition of the six review items:

1. **Fixed** — the "Delete delivery" confirm row now moves keyboard focus to
   "Delete permanently" when it mounts (`permanentDeleteRef` + `useEffect`), and the
   row carries `role="status"`.
2. **Fixed** — Overview and Deliveries demote the header "New delivery" brass primary
   to `btn-secondary` while the list is empty; the empty state's CTA becomes the sole
   primary on those screens when empty.
3. **Accepted as ground truth** — `chip-info` (`#7ba7c4`) recorded in DESIGN.md as the
   non-verdict state-chip vocabulary under Operate; not removed.
4. **Fixed** — inline links unified to `text-ink` + `hover:text-accent` (Findings ×2).
5. **Fixed** — SHA-256 copy feedback now uses `role="status"` / `aria-live="polite"`
   per-row ("SHA-256 copied" / clipboard-failure message), plus an inline failure note
   on the failing row. `copyStatus` was replaced by per-file `copiedId`/`copyFailId`.
6. **Honest as written, copy refreshed** — the Findings screen still renders no
   findings until a delivery's files are inspected; its copy now names deterministic
   inspection and evidence instead of implying findings arrive on their own.

Note: the SHA-256 feedback work required fixing a dangling-state regression caught by
typecheck during this phase (incomplete `copyStatus` → `copiedId/copyFailId` rewrite);
the shipped shape is verified by `cast-web` typecheck and the 310-test suite, not by a
browser capture.
