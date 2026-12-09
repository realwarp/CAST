# Review of demo/cast-demo.mp4

Method: 13 frames extracted with ffmpeg (t = 2, 7, 16, 22, 31, 38, 46, 54, 62, 67 s and two more), each viewed at 1920x1080.
Checked: legibility, caption vs UI, pacing. Reviewer = the same session that made the video (no independent reviewer).

| Time | Caption (short) | UI check | Result |
|---|---|---|---|
| 2 s | Title | Flute credit and "synthetic / local" line present | OK |
| 7 s | Two deliveries, both NEEDS REVIEW; verdict is a snapshot, not an approval | Both rows NEEDS REVIEW; page text "A verdict is a snapshot ... not an approval or a guarantee" | OK |
| 16 s | cost-summary.docx names Contoso Ltd; proposal.docx names Northwind Traders | Evidence boxes: "client: Contoso Ltd", "prepared for: Northwind Traders"; text names both files | OK |
| 22 s | Both stated values cited; recorded decision Resolved with reason | "Decided: Resolved" badge, reason text visible | OK |
| 31 s | Aurora Refresh has 1 finding left: recipient mismatch | "1 finding awaiting a decision", recipient_mismatch | OK |
| 38 s | Decision history append-only; re-evaluation adds a row | Same sentence on page; two history rows | OK |
| 46 s | Masked by default; quote "It records what CAST found. It does not approve release." | Quote is on the page; Masked radio selected | OK |
| 54 s | Record HTML: NEEDS REVIEW - NOT A RELEASE APPROVAL; evidence masked; analysis incomplete | Title, "Evidence details withheld", "Package analysis incomplete" | OK |
| 62 s | verify.mjs accepts it (exit 0); accidental change only | Output "OK manifest digest c9ea61...", exit code 0; matches record digest on the HTML | OK |
| 67 s | End card | READY is a snapshot, not a guarantee; data synthetic | OK |

## Findings

1. Legibility: body text in the real UI is small (about 12-14 px on screen) but readable on the evidence and decision scenes. Captions (34 px) are clear. The Overview and Findings scenes have the smallest text.
2. Accuracy: every caption matches visible text. No claim of READY or approval. The first caption pair of the release scene states "0 blocking conditions, 1 review item", as shown.
3. Pacing: scenes run 7-12 s with 0.4 s fades. Caption changes at 6 s (evidence) and 4.8 s (release) give about 5 s reading time per two lines. Acceptable; a viewer may want to pause on the evidence scene.
4. Cosmetic: the page clip shows a hard bottom edge on every UI scene, and the release record panel scene has a large empty lower half. The camera move is a slow sideways drift only. No re-render done for these.
5. Honesty notes (also in README): decision and export made through the API; verify scene is a styled panel with real captured output; the reviewer name inside the UI is "user".
6. Not checked: playback in other players, audio (none), colour on other displays.

Re-render needed: no.
