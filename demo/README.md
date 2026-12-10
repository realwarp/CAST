# CAST demo video

`demo/cast-demo.mp4`: 82 s, 1920x1080, 30 fps, H.264, no audio (R2 render, see `demo/REVIEW-R2.md`). It shows the real CAST web app
(`apps/web/src`, unmodified) as cinematic scenes made with
[Flute by Web Prodigies](https://github.com/webprodigies-org/flute).
The first render (70 s, smaller text, hard bottom crop, faster captions) is kept as `demo/cast-demo-v1.mp4`.

## What the video shows

| Time | Scene | What is on screen |
|---|---|---|
| 0-4 s | Title | Title card (ffmpeg text) |
| 4-13 s | Overview | Real Overview page, two deliveries, both NEEDS REVIEW |
| 13-29 s | Package intelligence | Real "Cross-file consistency" section: Contoso Ltd vs Northwind Traders, with both cited values and a recorded decision (Resolved) |
| 29-37 s | Findings | Real Findings page: findings still awaiting a decision |
| 37-49 s | Release decision | Real release decision panel: NEEDS REVIEW, 0 blocking, 1 review item, the open recipient-mismatch item |
| 49-57 s | Release record panel | Real export panel (masked evidence, Download JSON/HTML) |
| 57-67 s | Record HTML | The exported record, opened as HTML ("NEEDS REVIEW - NOT A RELEASE APPROVAL") |
| 67-77 s | verify.mjs | Real stdout of `packages/release-record/verify.mjs`, exit code 0 |
| 77-82 s | End card | Closing text (ffmpeg text) |

Honest limits of the demo:

- The reviewer decision (Resolved, with a reason) and the record export were made through the CAST HTTP API
  (`demo/record.mjs`), the same calls the UI makes. The video shows the results in the real UI, not mouse clicks.
- The release state stays **NEEDS REVIEW**: one finding (recipient mismatch) is left open on purpose. No READY is shown.
- The verify scene is a plain terminal-style panel holding the real captured output. It is not a live terminal.
- Pages are shown as clipped, zoomed (CSS `zoom: 1.6`) and slid sections with a fade at the bottom edge (CSS translate/crop/mask, no content changed). All data is synthetic
  (`@cast/synth` scenarios `client-mismatch` and `consistent`).
- The Findings page also lists 11 low-importance metadata findings of the second delivery ("Harbor Brand Kit"). They are real.

## Tools and versions

| Tool | Version |
|---|---|
| Flute (`@webprodigies/flute`, MIT, local, no account) | 0.1.2 |
| Vite / React | 7.3.8 / 19 |
| Playwright (used by Flute export) | 1.58.2 (Chromium headless shell) |
| ffmpeg | 8.1.2 (gyan.dev full build) |
| Node / Bun | 22.15.0 / 1.4.4 |

Nothing was uploaded. Flute needs no login; ffmpeg and Chromium run locally.

## How it was made

Flute is installed in `demo/flute-host` (outside product source; `node_modules`, scratch data and renders are git-ignored).
The host is a small Vite app that imports the real `apps/web/src` components (`src/demo/RealApp.tsx`) and proxies `/api`
to a scratch CAST server. Each scene is a Flute file pair in `demo/flute-host/src/flute/scenes/`
(`<id>.scene.json` camera/focus/motion, `<id>.tsx` the real UI inside a `Surface`).

```powershell
# 1. Scratch CAST server (repo root); needs `bun run build` done once
$env:CAST_PORT="4390"; $env:CAST_DATA_DIR="$PWD\demo\flute-host\scratch\cast-data"; bun run start

# 2. Dataset + decision + record (repo root, second shell)
$env:CAST_API="http://127.0.0.1:4390"; node demo/seed.mjs; node demo/record.mjs

# 3. Flute host (demo/flute-host)
npm install            # first time only
npx vite               # http://localhost:5190, proxies /api to 4390
npx flute export --url "http://localhost:5190/?flute-preview=1&flute-scene=overview" --output out/overview.mp4 --fps 30 --width 1920 --height 1080
# repeat for: package-intel findings release-state record-panel record-html verify-output
npx playwright install chromium   # once, if Flute asks for a browser

# 4. Captions and join (demo/flute-host)
powershell -NoProfile -File ../compose.ps1 -Out scratch/new.mp4   # review frames, then copy to demo/cast-demo.mp4 (default -Out is ../cast-demo.mp4)
```

Notes: `seed.mjs` writes `scratch/seed.json`. In this run that file was written by hand from the API listing because
the first `seed.mjs` run stopped at a removed `/findings` call (fixed afterwards). Run `seed.mjs` only on an empty scratch data folder.

Files: `seed.mjs`, `record.mjs`, `compose.ps1` (captions), `flute-host/` (scenes, host), `REVIEW.md` (v1 review), `REVIEW-R2.md` (R2 changes and review), `cast-demo-v1.mp4` (first render).

R2 re-rendered the same scenes from the same scratch data (no re-seed, no new API calls); `apps/web` had no commits since the v1 render. A `flute export` refuses to overwrite: delete `out/<scene>.mp4` first.
