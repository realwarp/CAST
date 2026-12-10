# Review R2 of demo/cast-demo.mp4

New video: `demo/cast-demo.mp4`, 82 s, 1920x1080, 30 fps, H.264, 9.5 MB.
Old video kept unchanged as `demo/cast-demo-v1.mp4` (70 s).

## What was changed

The product code is unchanged. The web UI has had no commits since the v1 video (`git log` on `apps/web` ends at f7fd075,
the commit the v1 video was made from), so the same scratch data and the same real UI were re-rendered. No re-seed, no new
API calls: the decision and the export are the ones `demo/record.mjs` made for v1.

| Defect in v1 | Fix in R2 | Where |
|---|---|---|
| Hard bottom crop (page cut mid-line, edge right above the caption) | Page panel ends at about y = 850 of 1080 and fades out over its last 12 % (CSS `mask-image`). Captions sit in the black band below it and never cover UI. Section offsets re-measured so each scene starts at its heading. | `demo/flute-host/src/flute/scenes/*.tsx` |
| Small UI text (about 12-14 px on screen) | Real UI rendered at CSS `zoom: 1.6` in a 1760x800 panel, flat camera (rotateY 0, was -8). Body text is now about 20-24 px on screen, code text about 18-20 px. Verify panel font 17 -> 21 px. | same, plus `*.scene.json` |
| Fast captions | Scenes lengthened (package intelligence 12 -> 16 s, release decision 9 -> 12 s, record HTML 9 -> 10 s, verify 7 -> 10 s, overview 8 -> 9 s). Every caption is on screen 5.0-9.2 s, about 2.3-3 words per second. Caption font 34 -> 40 px. | `demo/compose.ps1` |
| Release-scene caption "decision history is append-only; a re-evaluation adds a row" | The history table is not in the new, tighter frame, so the caption now says only what is visible: "The open item is the recipient mismatch, still unresolved." | `demo/compose.ps1` |

`compose.ps1` now takes `-Out` (default `../cast-demo.mp4`) so a new render can be reviewed before it replaces the shipped file.

## Caption timing (from compose.ps1)

| Scene | Caption | On screen |
|---|---|---|
| Overview | two deliveries, both NEEDS REVIEW | 8.2 s |
| Package intelligence 1 | Contoso Ltd vs Northwind Traders | 7.5 s |
| Package intelligence 2 | both values cited; Resolved with reason | 7.5 s |
| Findings | 1 left: recipient mismatch | 7.2 s |
| Release decision 1 | NEEDS REVIEW, 0 blocking, 1 review item | 6.0 s |
| Release decision 2 | open item still unresolved | 5.0 s |
| Record panel | masked by default; quote | 7.2 s |
| Record HTML | NOT A RELEASE APPROVAL; masked; incomplete | 9.2 s |
| verify.mjs | exit code 0; accidental change only | 9.2 s |

## Frames reviewed

Method: ffmpeg contact sheets at one frame every 2 s (41 frames, 4 sheets of 3x4), plus full-size frames at
t = 2, 8, 14, 22, 28, 33, 40, 46, 51, 57, 63, 70, 77, 80 s, and one full-size test frame per scene during rendering.

| Check | Result |
|---|---|
| Crop: no UI line cut by a hard edge at the bottom; no caption over UI | OK on all 41 sheet frames. The fade-out last row is visible but dimmed on purpose. |
| Crop: right edge | OK. The v1 clipping of "2 files considered" / "Triage..." is gone. |
| Text size: evidence values, badges, quote, record title, digest | Readable at 1080p full frame (t22, t46, t57, t70). |
| Caption vs UI | Every caption names text visible in the same frame (Contoso Ltd, Northwind Traders, Decided: Resolved, 1 finding awaiting a decision, 0 blocking condition(s) / 1 review item(s), Masked default, NOT A RELEASE APPROVAL, exit code 0). |
| Pacing | Each caption spans 3-5 sheet frames (6-10 s). No caption changes mid-sentence. |
| No READY or approval shown | OK. |

## Remaining limits

- The release scene no longer shows the "Release decision" heading or the decision history rows; they do not fit the
  zoomed frame. The caption was changed to match, so the append-only history is no longer claimed in the video.
- The top of each UI panel is a plain hard edge at y = 50 (no fade). It sits above the first line of content, not through it.
- Small grey helper text (for example "Masking does not remove file names...") is about 16 px on screen: readable full screen, small on a laptop window.
- The verify panel is still tilted and has empty space below the output.
- Once during composing, ffmpeg left the verify segment without an index (`moov atom not found`) in two runs of
  `compose.ps1`. The same command run by hand worked, and the final join used that segment. Cause not found.
- Disclosures are unchanged: the reviewer decision and the export were made through the CAST HTTP API (`demo/record.mjs`),
  not by mouse clicks in the UI; the verify scene is a styled panel holding the real captured stdout of
  `packages/release-record/verify.mjs`, not a live terminal. All data is synthetic.
- Not checked: playback in other players, small-screen viewing, colour on other displays.

## Self-review caveat

The same session that rendered the video reviewed it. Nobody independent has watched it. Frames were judged by eye from
extracted stills; motion between stills (2 s apart) was not watched in a player.
