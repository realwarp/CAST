---
name: CAST
description: A matte-charcoal verification instrument for project handoffs — warm-white Archivo, Fragment Mono measurement, one brass accent.
colors:
  ground: "#141311"
  surface: "#1b1917"
  surface-2: "#232120"
  line: "#2d2a27"
  line-strong: "#3a3632"
  ink: "#ece7dc"
  ink-2: "#b7afa2"
  ink-3: "#8a8375"
  accent: "#d8a44a"
  accent-strong: "#e4b568"
  accent-ink: "#241c0e"
  ready: "#8fbe74"
  review: "#d8a44a"
  blocked: "#e07862"
  info: "#7ba7c4"
typography:
  display:
    fontFamily: '"Archivo Variable", "Archivo", system-ui, sans-serif'
    fontSize: "1.5rem"
    fontWeight: 700
    letterSpacing: "-0.01em"
  title:
    fontFamily: '"Archivo Variable", "Archivo", system-ui, sans-serif'
    fontSize: "0.875rem"
    fontWeight: 640
    letterSpacing: "0.02em"
  body:
    fontFamily: '"Archivo Variable", "Archivo", system-ui, sans-serif'
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.625
  control:
    fontFamily: '"Archivo Variable", "Archivo", system-ui, sans-serif'
    fontSize: "0.875rem"
    fontWeight: 530
    letterSpacing: "0.01em"
  label:
    fontFamily: '"Archivo Variable", "Archivo", system-ui, sans-serif'
    fontSize: "0.6875rem"
    fontWeight: 590
    letterSpacing: "0.09em"
  mono:
    fontFamily: '"Fragment Mono", ui-monospace, monospace'
    fontSize: "0.75rem"
    fontWeight: 400
    letterSpacing: "0.01em"
  chip:
    fontFamily: '"Fragment Mono", ui-monospace, monospace'
    fontSize: "0.6875rem"
    fontWeight: 400
    letterSpacing: "0.04em"
  verdict:
    fontFamily: '"Archivo Variable", "Archivo", system-ui, sans-serif'
    fontSize: "0.75rem"
    fontWeight: 620
    letterSpacing: "0.06em"
rounded:
  sm: "3px"
  md: "4px"
spacing:
  "0.5": "0.125rem"
  "1": "0.25rem"
  "1.5": "0.375rem"
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.25rem"
  "6": "1.5rem"
  "7": "1.75rem"
  "8": "2rem"
  "10": "2.5rem"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0.4rem 0.85rem"
  button-primary-hover:
    backgroundColor: "{colors.accent-strong}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0.4rem 0.85rem"
  button-secondary-hover:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0.3rem 0.55rem"
  button-ghost-hover:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.blocked}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0.4rem 0.85rem"
  field:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0.45rem 0.6rem"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
  panel-body:
    padding: "1.1rem"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0.5rem 0.75rem"
  nav-item-active:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    typography: "{typography.chip}"
    rounded: "{rounded.sm}"
    padding: "0.14rem 0.45rem"
  chip-ready:
    textColor: "{colors.ready}"
  chip-blocked:
    textColor: "{colors.blocked}"
  chip-review:
    textColor: "{colors.review}"
  chip-info:
    textColor: "{colors.info}"
  verdict:
    textColor: "{colors.ink-3}"
    typography: "{typography.verdict}"
    rounded: "{rounded.sm}"
    padding: "0.28rem 0.7rem"
  verdict-ready:
    textColor: "{colors.ready}"
  verdict-review:
    textColor: "{colors.review}"
  verdict-blocked:
    textColor: "{colors.blocked}"
  table-header:
    textColor: "{colors.ink-3}"
    typography: "{typography.label}"
    padding: "0.5rem 1.1rem"
  table-cell:
    typography: "{typography.body}"
    padding: "0.6rem 1.1rem"
---

# Design System: CAST

## Overview

**Creative North Star: "The Press Proof Sheet"**

CAST is a verification instrument, not a dashboard. The interface reads like a press proof sheet laid out on a matte charcoal table: the deep ground is the table, panels are sheets resting on it in two raised layers, hairline warm borders are the registration marks, and every fact arrives typeset as evidence — measurements in Fragment Mono, claims in warm-white Archivo, decisions stamped in a single brass. Nothing glows, nothing floats, nothing casts a shadow; the surface is matte everywhere, and the only drama on screen is the state of the handoff itself.

It is an operator's tool, desktop-first and dense but calm: a fixed left rail and one content column of stacked panels and tables. Hierarchy is led by weight and tracking across a deliberately narrow size scale rather than by size jumps or ornament. Color beyond the warm neutral ramp appears only to report a state — a verdict, a file status, a restricted term. The release verdict is rendered as a decision the operator makes, never decoration the tool performs on their behalf.

The system refuses hero-metric scaffolds, icon-card grids, and glow-on-dark dashboards. There is no iconography at all: words carry meaning, Fragment Mono carries measurement, and state color carries status. The tone is plain and direct, like a proof sheet annotating itself.

**Key Characteristics:**
- Matte deep-charcoal ground rising through exactly two raised layers, bounded by hairline warm borders — no shadows, no blurs, no glows; the single gradient in the system is the loading skeleton's sweep
- Warm-white Archivo Variable led by weight (400–800) and tracking; Fragment Mono reserved for measurement (hashes, sizes, timestamps, counts)
- One brass accent for primary action, current position, attention, and the needs-review verdict — measured at 0.35–1.19% of pixels per screen
- Green, coral, and blue exist only as state vocabulary — verdicts, file statuses, restricted terms — never decoration
- Crisp near-square corners: 3px on controls, 4px on containers
- Desktop-first Operate shell — fixed left rail (216px) plus a single content column; no phone layout
- Keyboard focus is always visible: a 2px brass outline with 2px offset; every token pair in use passes WCAG AA

## Colors

A warm near-monochrome: dark charcoal ground rising through two raised layers to warm-white ink, with one brass stamp and three quiet state colors that only ever report.

### Primary
- **Handstamp Brass** (#d8a44a): the single accent. Carries the primary action of a panel, the operator's current position (the rail's tick and active fill), attention (focus rings, drag-hover, links on hover), and the needs-review verdict. Measured at 0.35–1.19% of pixels per screen; its rarity is the point.
- **Brightened Brass** (#e4b568): the hover state of brass fills — never a resting color.
- **Brass Ink** (#241c0e): the near-black warm brown for text set on brass fills (primary buttons).

### Secondary
- **Verified Green** (#8fbe74): the ready verdict and inspected file status — success is a state to report, not a mood.
- **Review Brass** (#d8a44a): the needs-review verdict, deliberately the same value as the accent: review is the state that asks for the operator's judgment, the accent's semantic home.
- **Blocked Coral** (#e07862): the blocked verdict, rejected and unsupported files, field errors, destructive confirmations, and restricted terms.
- **Inspector Blue** (#7ba7c4): the quiet state blue — "must include" requirements, demo deliveries, the inspecting state. State vocabulary alongside the verdict colors, distinct from the brass accent.

### Neutral
- **Deep Charcoal** (#141311): the app ground — and the fill of text fields, which sink into the ground rather than rise from it.
- **Panel Charcoal** (#1b1917): the first raised layer; every panel's fill.
- **Hover Charcoal** (#232120): the second raised layer — active nav rows, hover fills, and the skeleton's base tone.
- **Warm Hairline** (#2d2a27): panel borders, header underlines, dividers, and table rules.
- **Deep Hairline** (#3a3632): the stronger interactive outline — field borders, secondary-button borders, chip borders.
- **Warm White** (#ece7dc): primary text.
- **Warm Grey** (#b7afa2): secondary text.
- **Deep Warm Grey** (#8a8375): tertiary text, placeholders, labels, and hints.

Contrast, measured on the built screens — every pair in use passes WCAG AA: Warm White on Deep Charcoal 15.06:1, Warm Grey on Panel Charcoal 8.07:1, Deep Warm Grey on Panel Charcoal 4.66:1, Handstamp Brass on Deep Charcoal 8.25:1, Brass Ink on brass 7.48:1, Verified Green on Panel Charcoal 8.17:1, Blocked Coral on Panel Charcoal 5.87:1, Inspector Blue on Panel Charcoal 6.82:1.

### Named Rules
**The One Accent Rule.** Brass (#d8a44a) is the only accent in the system, reserved for primary action, current position, attention, and the needs-review verdict. If brass appears anywhere else, it is wrong — and it stays under roughly 1.2% of pixels per screen. Its rarity is the point.

**The Verdicts-Only Rule.** Green, coral, and the state blue exist only to report a state — release verdicts, file statuses, restricted terms, errors. They are vocabulary, not decoration. If a color is not reporting a state, it is not on screen.

## Typography

**Display Font:** Archivo Variable (with Archivo, system-ui, sans-serif fallbacks)
**Body Font:** Archivo Variable (same stack)
**Measurement Font:** Fragment Mono (with ui-monospace, monospace fallbacks)

**Character:** A workhorse grotesque doing quiet instrument work. Archivo is a variable font, so hierarchy is tuned with fine weight steps (400 → 800) and tracking rather than size jumps; Fragment Mono is the readout font — the voice of the machine reporting a fact. Archivo narrates, Fragment Mono measures, and they never trade places.

### Hierarchy
- **Display** (700, 24px, −0.01em tracking): page titles, one per screen.
- **Title** (640, 14px, +0.02em): panel titles; empty-state titles run the same weight at 15px.
- **Body** (400, 14px, 1.625 line-height): prose, table cells, hints — capped at 52–75 characters per line.
- **Control** (530, 14px, +0.01em): buttons, nav links, and file names — the interactive register.
- **Label** (590, 11px, +0.09em, uppercase): field labels and table column headers.
- **Mono — measurement** (Fragment Mono 400, 12px, +0.01em): hashes, byte sizes, formats, timestamps, counts.
- **Chip** (Fragment Mono 400, 11px, +0.04em): state chips.
- **Verdict** (620, 12px, +0.06em, uppercase): verdict badges.
- **Wordmark** (800, 20px, −0.02em): the CAST wordmark in the rail, above a 12px/430 tagline.

### Named Rules
**The Measurement-in-Mono Rule.** Anything measured or machine-generated — SHA-256 hashes, byte sizes, MIME formats, timestamps, counts ("4 listed", "12 events") — is set in Fragment Mono. Anything a human wrote is Archivo. The two typefaces divide fact from narration; never typeset measurement in Archivo or prose in mono.

**The Weight-Leads Rule.** Hierarchy is carried by weight and tracking, not size: the whole app spans 11–24px while Archivo steps 400 → 430 → 530 → 560 → 590 → 620 → 640 → 700 → 800. Reach for a weight step before a size step.

## Layout

One spatial model: a fixed left rail plus a single content column. The rail is the only permanent chrome; the column is the work.

- **Rail:** fixed, 216px (13.5rem) wide, full height, hairline right border on the ground. Wordmark and tagline at top, five text links (Overview / Deliveries / Findings / Reports / Settings), privacy note at the bottom. The active link takes a Hover Charcoal fill and a 2px brass tick; inactive links sit in Warm Grey and fill Panel Charcoal on hover (150ms).
- **Content column:** inset 216px from the rail, 40px horizontal and 32px vertical padding. The page header (display title plus a one-line intro capped at 68ch) sits 28px above the content.
- **Panels stack in one column, 24px apart.** No multi-column tiling, no card grids.
- **Forms** cap at 832px (52rem); their two-column label grids (20px gutter) collapse to one column below 720px.
- **Prose line lengths:** intros ≤68ch, briefs ≤75ch, empty-state teaching copy ≤52ch.
- **Tables are the primary listing form:** full width inside panels, 11px uppercase column heads, 14px cells, hairline row rules, quiet row-hover fill.
- **Responsive behavior:** desktop-first — excellent at 1280px and up, usable to ~900px. Below 900px the rail collapses into a full-width horizontal strip pinned above the content (which gains 96px top padding and 16px side padding); below 720px form grids stack. There is no phone layout.

**The One-Column Rule.** Content is a single stacked column of panels and tables over the fixed rail. Never tile panels into grids or split the column; the rail is the only permanent chrome.

## Elevation & Depth

This system has no shadows, no blurs, and no glows — anywhere. Depth is tonal: the deep ground, then two raised charcoal layers (panels, then hover fills), bounded by hairline warm borders. Focus is not elevation either: it is a brass outline (2px, 2px offset), never a halo. The only gradient in the system is the loading skeleton's sweep between the two surface tones.

**The Matte Rule.** Nothing casts, glows, or blurs. Depth comes only from the two raised charcoal layers and hairline borders; the skeleton's loading sweep is the one permitted gradient.

## Shapes

Crisp near-square rectangles with hairline strokes. Controls round at 3px (buttons, fields, chips, verdict badges, nav items, skeletons); containers round at 4px (panels, dropzones, error notes). Borders are 1px hairlines — Warm Hairline for panel edges and dividers, Deep Hairline for interactive outlines. The dropzone is the one dashed border (dashed Deep Hairline, turning solid brass on drag or hover). The rail's position tick is a 2px-wide, 17.6px-tall fully-rounded brass bar. Text selection inverts to brass at 30% behind Warm White. No circular, pill, or organic silhouettes anywhere else.

**The One-Shape-Per-Concept Rule.** Each concept has exactly one shape, used identically everywhere: buttons are buttons, chips are chips, verdicts are verdicts. Never remix a chip into a badge or a panel into a card.

## Components

### Buttons
One control family, four variants, all sharing 3px corners, 14px/530 type at +0.01em tracking, 160ms ease-out color transitions, and the brass focus outline.
- **Shape:** near-square (3px radius), 1px border, padding 0.4rem 0.85rem.
- **Primary:** brass fill with Brass Ink text; hover brightens to Brightened Brass. Exactly one per panel — the action that moves work forward.
- **Secondary:** transparent with a Deep Hairline border and Warm White text; hover fills Hover Charcoal and borders Warm Grey. Used beside a primary ("Cancel") and for file choosers.
- **Ghost:** borderless Warm Grey text at reduced padding (0.3rem 0.55rem); hover fills Hover Charcoal and lifts text to Warm White. Tertiary row actions (Edit, Remove, Keep).
- **Danger:** transparent with a coral border (45% mix) and coral text; hover washes coral at 12%. Destructive confirmations only.
- **Focus / Disabled:** focus-visible is the 2px brass outline, 2px offset; disabled dims to 45% opacity.

### Chips
Quiet mono state markers: Fragment Mono at 11px (+0.04em), Warm Grey text, transparent ground, Deep Hairline border, 3px radius, padding 0.14rem 0.45rem. State variants recolor text and border (45% mix) only — green for inspected, coral for rejected or restricted terms, brass for review, blue for "must include", demo, and inspecting.

### Panels
The container of nearly everything: Panel Charcoal fill, Warm Hairline border, 4px radius. The header band carries a 14px/640 title (+0.02em) with actions right-aligned (counts render in mono) above a hairline underline, padded 0.85rem 1.1rem 0.75rem; the body is padded 1.1rem. Tables may replace the body edge-to-edge, keeping the header's underline as the table's top rule.

### Inputs / Fields
Fields sink rather than rise: Deep Charcoal fill (darker than their panel), Deep Hairline border, 3px radius, 14px text, padding 0.45rem 0.6rem. Placeholders sit in Deep Warm Grey; hover borders Warm Grey; focus borders brass; focus-visible adds the brass outline (1px offset). Labels sit above in the 11px uppercase micro-label, holding 0.4rem below the label before the field; hints sit below in 12px Deep Warm Grey (1.55 line-height); field errors render below in coral 12px. Textareas resize vertically (min 5.5rem, 1.55 line-height). Native checkboxes take the brass accent.

### Navigation
Text-only rail links (see Layout): 14px/530 at +0.01em, 3px corners, 150ms color/fill transitions. Active = Hover Charcoal fill, Warm White text, brass tick; hover = Panel Charcoal fill; the skip link appears on focus as a brass chip with Brass Ink text. Below 900px the rail becomes a top strip — links inline and centered, no tick, no footer.

### Verdict Badge (signature)
The release decision itself, larger than a chip and louder than prose: 12px/620 uppercase at +0.06em, 3px radius, padding 0.28rem 0.7rem. Ready, review, and blocked render their state color as text with a 55% border and a 9% wash; unevaluated is Warm Grey text on a Deep Hairline border with no wash. It states a decision the operator made — never a progress indicator.

### Data Table (signature)
The primary listing form, edge-to-edge in panels: 11px uppercase 590 column heads (+0.09em) in Deep Warm Grey under a Warm Hairline rule; 14px cells padded 0.6rem 1.1rem with hairline row rules (55% mix, last row open); row hover fills Hover Charcoal at 55% over 120ms. Measurement columns — sizes, hashes, timestamps — render in mono.

### Loading, Empty, and Error States
- **Skeletons, not spinners:** 3px-radius blocks sweeping 1.4s ease-out between the two surface tones — the system's only gradient.
- **Empty states teach:** a 15px/640 title, up to 52ch of Warm Grey explanation, and the brass action that starts the work.
- **Error notes:** coral border (45%) and wash (8%), 4px radius, 14px/1.5 — they name the problem and the recovery.
- **Dropzone:** the one dashed hairline rectangle; drag or hover turns the border brass with a 5% brass wash.

## Do's and Don'ts

### Do:
- **Do** set every measurement in Fragment Mono at 12px — hashes, sizes, formats, timestamps, counts.
- **Do** keep brass to primary action, current position, attention, and the needs-review verdict — roughly 1% of pixels per screen.
- **Do** lead hierarchy with weight steps (530 → 640 → 700) and tracking before reaching for a larger size.
- **Do** build hover and focus from the existing ramp — hairline border shifts and tonal fills over 120–160ms ease-out; keyboard focus is always the 2px brass outline with 2px offset.
- **Do** use one primary action per panel; secondary actions outline, tertiary actions go ghost.
- **Do** show loading as skeletons, and write empty states that teach (title, ≤52ch explanation, brass action).
- **Do** cap prose line lengths (52–75ch) inside the single content column.

### Don't:
- **Don't** add shadows, blurs, glows, or gradients — depth is tonal only (two raised layers plus hairlines); the skeleton sweep is the one exception.
- **Don't** use green, coral, or blue outside state reporting, and never use any color decoratively.
- **Don't** introduce iconography — words, mono, and state color carry meaning.
- **Don't** build hero-metric scaffolds, icon-card grids, or glow-on-dark dashboards.
- **Don't** tile panels into multi-column card grids; content is a single stacked column.
- **Don't** add a third typeface or leave the defined size scale (11–24px in use) — step the weight instead.
- **Don't** design below the ~900px collapsed-rail layout; there is no phone layout.
