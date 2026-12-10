# Accessibility review (G9)

Base: HEAD c74bdd3. Scope: `apps/web/src`. No engine, policy or server change.

## Fix for G9

`AppShell.tsx` had `<main key={pathname}>`, which remounted the whole content area on every navigation. The key is removed. On a route change the shell now:

1. moves focus to the page `<h1>` (or `<main>`, which is now `tabIndex={-1}`),
2. sets `document.title` to `<Heading> - CAST`,
3. announces `<Heading> page loaded` in a polite `role="status"` region (`data-testid="route-announcer"`).

The first load does not move focus, so the skip link stays the first Tab stop. A first draft used a "first render" flag. Under React StrictMode the effect runs twice, so it focused the heading on load and bypassed the skip link. It now compares against the previous pathname. Chrome confirmed this: Tab 1 on a fresh load is "Skip to content", and Enter moves focus to `main#content`.

## Method

- Real Chrome (Playwright `channel: "chrome"`, headless) against the Vite dev server (5183) and API (4318). Scratch data dir, scratch delivery with 2 files, an inspection run, a NEEDS REVIEW decision and one masked record. Servers stopped afterwards.
- Routes: `/`, `/deliveries`, `/deliveries/new`, `/deliveries/:id` (workspace with Findings/decision, Release record and audit sections), `/findings`, `/reports`, `/settings`, unknown route. Widths 900, 1280 and 1440, with a full-page screenshot per route and width.
- Keyboard walk at 1280: Tab through every stop, recording tag, accessible name, computed outline. Workspace walk: 26 stops, all buttons, inputs and links named, all with a 2px solid outline.
- Automated audit: axe-core 4.x (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice), injected from a scratch folder outside the repo. Nothing was added to the repo or its lockfile.
- Contrast: WCAG relative-luminance ratios computed from the theme tokens in `styles.css`.
- Dialog check: workspace delete confirmation.
- Horizontal overflow check on six routes at 900, 1280 and 1440.

## Results

| Check | Result |
| --- | --- |
| Route change focus, title, announcement | Pass on all 5 nav links |
| `main` node kept across navigation | Pass (same DOM node) |
| Skip link first Tab stop, target focusable | Pass |
| Focus visible | Pass. 2px accent outline (8.25:1 on ground) on all stops. Nav links use the ink colour. |
| Accessible names | Pass after fix 2 |
| Delete confirmation | Focus moves to "Keep delivery". Escape returns focus to "Delete delivery". No modal `dialog` exists in the app (0 `dialog`/`role=dialog`), so no focus trap is needed. |
| Live regions | 6 `status` regions on the workspace, plus the new route announcer. Copy-hash and export results are announced. |
| Horizontal overflow | None at 900/1280/1440 |
| axe-core, before fixes | workspace: color-contrast (11 nodes), label-content-name-mismatch (2). Unknown route: page-has-heading-one. |
| axe-core, after fixes | 0 violations on all 8 routes |
| Console errors | None |

### Contrast ratios (before to after)

| Token | on ground | on surface | on surface-2 |
| --- | --- | --- | --- |
| ink `#ece7dc` | 15.06 | 14.22 | 13.00 |
| ink-2 `#b7afa2` | 8.55 | 8.07 | 7.38 |
| ink-3 `#8a8375` to `#9c9586` | 4.94 to 6.24 | 4.66 to 5.89 | **4.26** to 5.39 |
| accent `#d8a44a` | 8.25 | 7.79 | 7.12 |
| ready `#8fbe74` | 8.65 | 8.17 | 7.47 |
| blocked `#e07862` | 6.22 | 5.87 | 5.37 |
| info `#7ba7c4` | 7.22 | 6.82 | 6.23 |

Button text `accent-ink` on accent: 7.48. ink-3 on the review-tinted panel background (`#2c261c`): 3.99 before, 5.04 after. Those were the 11 axe failures.

## Fixes made

1. `AppShell.tsx`: G9 as above.
2. `DeliveryWorkspace.tsx`: the SHA-256 copy button's `aria-label` did not contain its visible text (WCAG 2.5.3). It now reads `<visible hash> - Copy SHA-256 for <file>`. Only that line was changed. The same file holds another worker's import-screen edits, which are not in this commit.
3. `styles.css`: `--color-ink-3` `#8a8375` to `#9c9586` so secondary text passes 4.5:1 on all surfaces.
4. `App.tsx`: the not-found page had no heading. "Page not found" is now an `<h1>` (focus target on route change).

## Not fixed, and limits

- No screen reader (NVDA, JAWS, VoiceOver) was run. Announcements are checked in the DOM only. Focus on the `<h1>` and the live region may both be read, so a screen reader may say the page name twice. This is untested.
- Keyboard walk covers one workspace state (NEEDS REVIEW with a masked record). READY, BLOCKED, error and empty states, the full-evidence acknowledgement flow, and the import screen (owned by another worker) were not walked.
- At exactly 900px the screenshots still show the left rail, not the compact strip the code comment describes. Not investigated. Layout is usable, with no overflow.
- Non-text contrast: `line-strong` borders on ground are 1.55:1. Cards and table rules are decorative, but input borders (`.field`) were not measured separately.
- Touch targets: several inline buttons are 15-21px tall (hash button, download links, "Go to finding"). WCAG 2.2 AA minimum (24px) was not enforced by axe here. Not fixed, as it needs layout changes.
- Reduced-motion and 200% zoom/text-resize were not tested.
- axe-core covers about a third of WCAG issues. Passing it is not a conformance claim.
- Scratch folder `<HOME>\.kiro\crew\scratch\a11y` holds the scripts, `result.json` and the screenshots in `screens/`.

## R6-B update (2026-12-11, HEAD 205ffd9 + web fixes)

New evidence, separate from the G9 review above (that review used Chrome, HEAD c74bdd3). Detail: `docs/R6-BROWSER-A11Y-VERIFICATION.md`.

- axe-core run again in Chrome, Edge, Firefox and WebKit: 18 runs each over all main routes, the populated workspace, the open delete dialog, the page after deletion and four error states. Before the fixes Chrome showed 3 violations (`listitem`, `aria-allowed-role`, `link-in-text-block`). After the fixes: 0 in all four browsers.
- The earlier line "No modal `dialog` exists in the app" is out of date in wording: the confirmation is a `role="alertdialog"`. It is still not modal and has no focus trap. Focus on open = "Keep delivery"; Escape closes and returns focus to the trigger (all four browsers).
- New: after deleting, focus is on the Deliveries `h1` and a `role=status` note says the delivery was deleted. Before this, only "Deliveries page loaded" was announced.
- WebKit (Playwright build): Tab skips links, so the skip link and sidebar are not Tab-reachable there. Browser default, not changed.
- Screen reader: NOT tested. NVDA is not installed; Narrator exists but its speech cannot be captured from here. axe and role/name reads are not a screen-reader test.
