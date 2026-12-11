# Third-party notices

CAST itself is MIT licensed (see [LICENSE](LICENSE)). This file lists the third-party
packages CAST depends on, the licenses they declare, and the assets that ship with the
repository. It was generated from `bun.lock` (main app) and
`demo/flute-host/package-lock.json` (demo tooling only) using the license field the npm
registry publishes for each exact locked version. License texts are not reproduced here;
they travel with each package when you install it. No third-party source code is copied into
this repository.

## Items to know about

| Item | License | What it means |
|---|---|---|
| lightningcss and its platform packages (12 entries) | MPL-2.0 | Weak, file-level copyleft. Pulled in by Tailwind CSS at build time only. Not modified, not linked into CAST source. Nothing in CAST source is affected. |
| caniuse-lite | CC-BY-4.0 | Data used by the build toolchain (browserslist). Attribution: data from caniuse.com / Alexis Deveria and contributors. Not shipped in the CAST server. |
| @fontsource-variable/archivo, @fontsource/fragment-mono | OFL-1.1 | Fonts. Allowed to redistribute and embed. See Fonts below. |
| pdfjs-dist, typescript, detect-libc, baseline-browser-mapping | Apache-2.0 | Permissive. pdfjs-dist is used at run time to read PDFs. |
| graceful-fs (demo tooling only) | BlueOak-1.0.0 | Permissive. |

Missing, unknown or GPL/AGPL/LGPL licenses: none found in either tree.
Ten `@cast/*` and app workspace packages are the project's own code and are not listed.

## Fonts

- **Archivo** (variable). SIL Open Font License 1.1, installed from `@fontsource-variable/archivo`. The web build bundles the font files from that package. OFL 1.1 permits bundling and redistribution with software. The font may not be sold on its own.
- **Fragment Mono**. SIL Open Font License 1.1, from `@fontsource/fragment-mono`. The web build bundles the 400 weight from that package, as with Archivo. The demo tooling imports Archivo only.
- **Segoe UI** is used by `demo/compose.ps1` to draw title and caption text into `demo/cast-demo.mp4` and `demo/cast-demo-v1.mp4`. It is a Microsoft system font and is not included in this repository. Text rendered into a video is not a font redistribution, but the owner should be aware of it. See [docs/PUBLICATION-AUDIT.md](docs/PUBLICATION-AUDIT.md).

## Flute

`demo/flute-host` is a small host project for [Flute](https://www.npmjs.com/package/@webprodigies/flute) (`@webprodigies/flute` 0.1.2, by Web Prodigies), used to render the demo video. The tool is installed from npm, not copied into the repository. The npm registry lists its license as MIT. The folder holds only the scene files and config written for CAST, plus a lockfile. `demo/flute-host/FLUTE.md` and `.flute/` are files that Flute's init command generated.

## Demo media

`demo/cast-demo.mp4` and `demo/cast-demo-v1.mp4` show the CAST web app (MIT, this repository) with synthetic documents made by `@cast/synth`. They contain no real client data. They use Archivo (OFL-1.1) and Segoe UI text (see above). No music or stock footage is used. They are covered by the same MIT license as the repository unless the owner decides otherwise.

## Test corpus

`docs/eval/corpus-manifest.json` lists public documents (US IRS, GSA, UK government and similar) by URL, size and SHA-256. The documents themselves are not in the repository. For the five US federal items the manifest records "public domain (not individually verified)". For the UK government items the manifest's `licence` field holds a file path, not a licence statement, so no licence is recorded for them. Such documents are normally published under the Open Government Licence, but that was not checked per document. The result files `docs/eval/results*.json` quote short excerpts (about 120 characters) from these documents as finding evidence. This is listed as an open issue in [docs/PUBLICATION-AUDIT.md](docs/PUBLICATION-AUDIT.md).

## Main app dependencies (184 packages)

Licenses: 0BSD: 1, Apache-2.0: 4, BSD-3-Clause: 1, CC-BY-4.0: 1, ISC: 6, MIT: 157, MPL-2.0: 12, OFL-1.1: 2

| Package | Version | License |
|---|---|---|
| @babel/code-frame | 7.29.7 | MIT |
| @babel/compat-data | 7.29.7 | MIT |
| @babel/core | 7.29.13 | MIT |
| @babel/generator | 7.29.13 | MIT |
| @babel/helper-compilation-targets | 7.29.13 | MIT |
| @babel/helper-globals | 7.29.7 | MIT |
| @babel/helper-module-imports | 7.29.7 | MIT |
| @babel/helper-module-transforms | 7.29.13 | MIT |
| @babel/helper-plugin-utils | 7.29.7 | MIT |
| @babel/helper-string-parser | 7.29.13 | MIT |
| @babel/helper-validator-identifier | 7.29.7 | MIT |
| @babel/helper-validator-option | 7.29.7 | MIT |
| @babel/helpers | 7.29.13 | MIT |
| @babel/parser | 7.29.13 | MIT |
| @babel/plugin-transform-react-jsx-self | 7.29.7 | MIT |
| @babel/plugin-transform-react-jsx-source | 7.29.7 | MIT |
| @babel/template | 7.29.7 | MIT |
| @babel/traverse | 7.29.13 | MIT |
| @babel/types | 7.29.11 | MIT |
| @emnapi/core | 1.11.3 | MIT |
| @emnapi/runtime | 1.11.3 | MIT |
| @emnapi/wasi-threads | 1.2.3 | MIT |
| @esbuild/aix-ppc64 | 0.28.2 | MIT |
| @esbuild/android-arm | 0.28.2 | MIT |
| @esbuild/android-arm64 | 0.28.2 | MIT |
| @esbuild/android-x64 | 0.28.2 | MIT |
| @esbuild/darwin-arm64 | 0.28.2 | MIT |
| @esbuild/darwin-x64 | 0.28.2 | MIT |
| @esbuild/freebsd-arm64 | 0.28.2 | MIT |
| @esbuild/freebsd-x64 | 0.28.2 | MIT |
| @esbuild/linux-arm | 0.28.2 | MIT |
| @esbuild/linux-arm64 | 0.28.2 | MIT |
| @esbuild/linux-ia32 | 0.28.2 | MIT |
| @esbuild/linux-loong64 | 0.28.2 | MIT |
| @esbuild/linux-mips64el | 0.28.2 | MIT |
| @esbuild/linux-ppc64 | 0.28.2 | MIT |
| @esbuild/linux-riscv64 | 0.28.2 | MIT |
| @esbuild/linux-s390x | 0.28.2 | MIT |
| @esbuild/linux-x64 | 0.28.2 | MIT |
| @esbuild/netbsd-arm64 | 0.28.2 | MIT |
| @esbuild/netbsd-x64 | 0.28.2 | MIT |
| @esbuild/openbsd-arm64 | 0.28.2 | MIT |
| @esbuild/openbsd-x64 | 0.28.2 | MIT |
| @esbuild/openharmony-arm64 | 0.28.2 | MIT |
| @esbuild/sunos-x64 | 0.28.2 | MIT |
| @esbuild/win32-arm64 | 0.28.2 | MIT |
| @esbuild/win32-ia32 | 0.28.2 | MIT |
| @esbuild/win32-x64 | 0.28.2 | MIT |
| @fastify/busboy | 3.2.5 | MIT |
| @fontsource-variable/archivo | 5.3.0 | OFL-1.1 |
| @fontsource/fragment-mono | 5.3.0 | OFL-1.1 |
| @jridgewell/gen-mapping | 0.3.13 | MIT |
| @jridgewell/remapping | 2.3.5 | MIT |
| @jridgewell/resolve-uri | 3.1.2 | MIT |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT |
| @jridgewell/trace-mapping | 0.3.31 | MIT |
| @napi-rs/canvas | 1.1.0 | MIT |
| @napi-rs/canvas-android-arm64 | 1.1.0 | MIT |
| @napi-rs/canvas-darwin-arm64 | 1.1.0 | MIT |
| @napi-rs/canvas-darwin-x64 | 1.1.0 | MIT |
| @napi-rs/canvas-linux-arm-gnueabihf | 1.1.0 | MIT |
| @napi-rs/canvas-linux-arm64-gnu | 1.1.0 | MIT |
| @napi-rs/canvas-linux-arm64-musl | 1.1.0 | MIT |
| @napi-rs/canvas-linux-riscv64-gnu | 1.1.0 | MIT |
| @napi-rs/canvas-linux-x64-gnu | 1.1.0 | MIT |
| @napi-rs/canvas-linux-x64-musl | 1.1.0 | MIT |
| @napi-rs/canvas-win32-arm64-msvc | 1.1.0 | MIT |
| @napi-rs/canvas-win32-x64-msvc | 1.1.0 | MIT |
| @napi-rs/wasm-runtime | 1.2.7 | MIT |
| @rolldown/pluginutils | 1.0.0-rc.3 | MIT |
| @rollup/rollup-android-arm-eabi | 4.68.2 | MIT |
| @rollup/rollup-android-arm64 | 4.68.2 | MIT |
| @rollup/rollup-android-x64 | 4.68.2 | MIT |
| @rollup/rollup-darwin-arm64 | 4.68.2 | MIT |
| @rollup/rollup-darwin-x64 | 4.68.2 | MIT |
| @rollup/rollup-freebsd-arm64 | 4.68.2 | MIT |
| @rollup/rollup-freebsd-x64 | 4.68.2 | MIT |
| @rollup/rollup-linux-arm-gnueabihf | 4.68.2 | MIT |
| @rollup/rollup-linux-arm-musleabihf | 4.68.2 | MIT |
| @rollup/rollup-linux-arm64-gnu | 4.68.2 | MIT |
| @rollup/rollup-linux-arm64-musl | 4.68.2 | MIT |
| @rollup/rollup-linux-loong64-gnu | 4.68.2 | MIT |
| @rollup/rollup-linux-loong64-musl | 4.68.2 | MIT |
| @rollup/rollup-linux-ppc64-gnu | 4.68.2 | MIT |
| @rollup/rollup-linux-ppc64-musl | 4.68.2 | MIT |
| @rollup/rollup-linux-riscv64-gnu | 4.68.2 | MIT |
| @rollup/rollup-linux-riscv64-musl | 4.68.2 | MIT |
| @rollup/rollup-linux-s390x-gnu | 4.68.2 | MIT |
| @rollup/rollup-linux-x64-gnu | 4.68.2 | MIT |
| @rollup/rollup-linux-x64-musl | 4.68.2 | MIT |
| @rollup/rollup-openbsd-x64 | 4.68.2 | MIT |
| @rollup/rollup-openharmony-arm64 | 4.68.2 | MIT |
| @rollup/rollup-win32-arm64-msvc | 4.68.2 | MIT |
| @rollup/rollup-win32-ia32-msvc | 4.68.2 | MIT |
| @rollup/rollup-win32-x64-gnu | 4.68.2 | MIT |
| @rollup/rollup-win32-x64-msvc | 4.68.2 | MIT |
| @tailwindcss/node | 4.3.5 | MIT |
| @tailwindcss/oxide | 4.3.5 | MIT |
| @tailwindcss/oxide-android-arm64 | 4.3.5 | MIT |
| @tailwindcss/oxide-darwin-arm64 | 4.3.5 | MIT |
| @tailwindcss/oxide-darwin-x64 | 4.3.5 | MIT |
| @tailwindcss/oxide-freebsd-x64 | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-arm-gnueabihf | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-arm64-gnu | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-arm64-musl | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-x64-gnu | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-x64-musl | 4.3.5 | MIT |
| @tailwindcss/oxide-wasm32-wasi | 4.3.5 | MIT |
| @tailwindcss/oxide-win32-arm64-msvc | 4.3.5 | MIT |
| @tailwindcss/oxide-win32-x64-msvc | 4.3.5 | MIT |
| @tailwindcss/vite | 4.3.5 | MIT |
| @tybys/wasm-util | 0.10.4 | MIT |
| @types/babel__core | 7.20.5 | MIT |
| @types/babel__generator | 7.27.0 | MIT |
| @types/babel__template | 7.4.4 | MIT |
| @types/babel__traverse | 7.28.0 | MIT |
| @types/bun | 1.4.4 | MIT |
| @types/estree | 1.0.10 | MIT |
| @types/node | 26.6.6 | MIT |
| @types/react | 19.3.0 | MIT |
| @types/react-dom | 19.3.0 | MIT |
| @vitejs/plugin-react | 5.2.0 | MIT |
| baseline-browser-mapping | 2.11.35 | Apache-2.0 |
| browserslist | 4.29.5 | MIT |
| bun-types | 1.4.4 | MIT |
| caniuse-lite | 1.0.30001826 | CC-BY-4.0 |
| convert-source-map | 2.0.0 | MIT |
| cookie | 1.1.1 | MIT |
| csstype | 3.2.3 | MIT |
| debug | 4.4.3 | MIT |
| detect-libc | 2.1.2 | Apache-2.0 |
| electron-to-chromium | 1.5.481 | ISC |
| enhanced-resolve | 5.26.1 | MIT |
| esbuild | 0.28.2 | MIT |
| escalade | 3.2.0 | MIT |
| fdir | 6.5.0 | MIT |
| fsevents | 2.3.3 | MIT |
| gensync | 1.0.0-beta.2 | MIT |
| graceful-fs | 4.2.11 | ISC |
| jiti | 2.7.0 | MIT |
| js-tokens | 4.0.0 | MIT |
| jsesc | 3.1.0 | MIT |
| json5 | 2.2.3 | MIT |
| lightningcss | 1.33.0 | MPL-2.0 |
| lightningcss-android-arm64 | 1.33.0 | MPL-2.0 |
| lightningcss-darwin-arm64 | 1.33.0 | MPL-2.0 |
| lightningcss-darwin-x64 | 1.33.0 | MPL-2.0 |
| lightningcss-freebsd-x64 | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm-gnueabihf | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm64-gnu | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm64-musl | 1.33.0 | MPL-2.0 |
| lightningcss-linux-x64-gnu | 1.33.0 | MPL-2.0 |
| lightningcss-linux-x64-musl | 1.33.0 | MPL-2.0 |
| lightningcss-win32-arm64-msvc | 1.33.0 | MPL-2.0 |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 |
| lru-cache | 5.1.1 | ISC |
| magic-string | 1.4.5 | MIT |
| ms | 2.1.3 | MIT |
| nanoid | 3.3.20 | MIT |
| node-releases | 2.0.63 | MIT |
| pdfjs-dist | 6.5.438 | Apache-2.0 |
| picocolors | 1.1.1 | ISC |
| picomatch | 4.0.7 | MIT |
| postcss | 8.5.32 | MIT |
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| react-refresh | 0.18.0 | MIT |
| react-router | 7.18.5 | MIT |
| react-router-dom | 7.18.5 | MIT |
| rollup | 4.68.2 | MIT |
| scheduler | 0.28.0 | MIT |
| semver | 6.3.2 | ISC |
| set-cookie-parser | 2.7.3 | MIT |
| source-map-js | 1.2.2 | BSD-3-Clause |
| tailwindcss | 4.3.5 | MIT |
| tapable | 2.3.3 | MIT |
| tinyglobby | 0.2.17 | MIT |
| tslib | 2.9.1 | 0BSD |
| typescript | 5.9.3 | Apache-2.0 |
| undici-types | 8.9.0 | MIT |
| update-browserslist-db | 1.3.4 | MIT |
| vite | 7.3.8 | MIT |
| yallist | 3.1.1 | ISC |
| zod | 3.25.76 | MIT |

## Demo tooling dependencies (`demo/flute-host`, 171 packages)

Not needed to build, run or test CAST. Install only if you want to re-render the demo.

Licenses: 0BSD: 1, Apache-2.0: 5, BSD-3-Clause: 1, BlueOak-1.0.0: 1, CC-BY-4.0: 1, ISC: 5, MIT: 143, MPL-2.0: 12, OFL-1.1: 2

| Package | Version | License |
|---|---|---|
| @babel/code-frame | 7.29.17 | MIT |
| @babel/compat-data | 7.29.17 | MIT |
| @babel/core | 7.29.17 | MIT |
| @babel/generator | 7.29.17 | MIT |
| @babel/helper-compilation-targets | 7.29.17 | MIT |
| @babel/helper-globals | 7.29.17 | MIT |
| @babel/helper-module-imports | 7.29.17 | MIT |
| @babel/helper-module-transforms | 7.29.17 | MIT |
| @babel/helper-plugin-utils | 7.29.17 | MIT |
| @babel/helper-string-parser | 7.29.17 | MIT |
| @babel/helper-validator-identifier | 7.29.17 | MIT |
| @babel/helper-validator-option | 7.29.17 | MIT |
| @babel/helpers | 7.29.17 | MIT |
| @babel/parser | 7.29.18 | MIT |
| @babel/plugin-transform-react-jsx-self | 7.29.7 | MIT |
| @babel/plugin-transform-react-jsx-source | 7.29.7 | MIT |
| @babel/template | 7.29.17 | MIT |
| @babel/traverse | 7.29.18 | MIT |
| @babel/types | 7.29.18 | MIT |
| @emnapi/core | 1.11.3 | MIT |
| @emnapi/runtime | 1.11.3 | MIT |
| @emnapi/wasi-threads | 1.2.3 | MIT |
| @esbuild/aix-ppc64 | 0.28.2 | MIT |
| @esbuild/android-arm | 0.28.2 | MIT |
| @esbuild/android-arm64 | 0.28.2 | MIT |
| @esbuild/android-x64 | 0.28.2 | MIT |
| @esbuild/darwin-arm64 | 0.28.2 | MIT |
| @esbuild/darwin-x64 | 0.28.2 | MIT |
| @esbuild/freebsd-arm64 | 0.28.2 | MIT |
| @esbuild/freebsd-x64 | 0.28.2 | MIT |
| @esbuild/linux-arm | 0.28.2 | MIT |
| @esbuild/linux-arm64 | 0.28.2 | MIT |
| @esbuild/linux-ia32 | 0.28.2 | MIT |
| @esbuild/linux-loong64 | 0.28.2 | MIT |
| @esbuild/linux-mips64el | 0.28.2 | MIT |
| @esbuild/linux-ppc64 | 0.28.2 | MIT |
| @esbuild/linux-riscv64 | 0.28.2 | MIT |
| @esbuild/linux-s390x | 0.28.2 | MIT |
| @esbuild/linux-x64 | 0.28.2 | MIT |
| @esbuild/netbsd-arm64 | 0.28.2 | MIT |
| @esbuild/netbsd-x64 | 0.28.2 | MIT |
| @esbuild/openbsd-arm64 | 0.28.2 | MIT |
| @esbuild/openbsd-x64 | 0.28.2 | MIT |
| @esbuild/openharmony-arm64 | 0.28.2 | MIT |
| @esbuild/sunos-x64 | 0.28.2 | MIT |
| @esbuild/win32-arm64 | 0.28.2 | MIT |
| @esbuild/win32-ia32 | 0.28.2 | MIT |
| @esbuild/win32-x64 | 0.28.2 | MIT |
| @fontsource-variable/archivo | 5.3.1 | OFL-1.1 |
| @fontsource/fragment-mono | 5.3.1 | OFL-1.1 |
| @jridgewell/gen-mapping | 0.3.13 | MIT |
| @jridgewell/remapping | 2.3.5 | MIT |
| @jridgewell/resolve-uri | 3.1.3 | MIT |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT |
| @jridgewell/trace-mapping | 0.3.31 | MIT |
| @napi-rs/wasm-runtime | 1.2.2 | MIT |
| @rolldown/pluginutils | 1.0.0-rc.3 | MIT |
| @rollup/rollup-android-arm-eabi | 4.70.2 | MIT |
| @rollup/rollup-android-arm64 | 4.70.2 | MIT |
| @rollup/rollup-android-x64 | 4.70.2 | MIT |
| @rollup/rollup-darwin-arm64 | 4.70.2 | MIT |
| @rollup/rollup-darwin-x64 | 4.70.2 | MIT |
| @rollup/rollup-freebsd-arm64 | 4.70.2 | MIT |
| @rollup/rollup-freebsd-x64 | 4.70.2 | MIT |
| @rollup/rollup-linux-arm-gnueabihf | 4.70.2 | MIT |
| @rollup/rollup-linux-arm-musleabihf | 4.70.2 | MIT |
| @rollup/rollup-linux-arm64-gnu | 4.70.2 | MIT |
| @rollup/rollup-linux-arm64-musl | 4.70.2 | MIT |
| @rollup/rollup-linux-loong64-gnu | 4.70.2 | MIT |
| @rollup/rollup-linux-loong64-musl | 4.70.2 | MIT |
| @rollup/rollup-linux-ppc64-gnu | 4.70.2 | MIT |
| @rollup/rollup-linux-ppc64-musl | 4.70.2 | MIT |
| @rollup/rollup-linux-riscv64-gnu | 4.70.2 | MIT |
| @rollup/rollup-linux-riscv64-musl | 4.70.2 | MIT |
| @rollup/rollup-linux-s390x-gnu | 4.70.2 | MIT |
| @rollup/rollup-linux-x64-gnu | 4.70.2 | MIT |
| @rollup/rollup-linux-x64-musl | 4.70.2 | MIT |
| @rollup/rollup-openbsd-x64 | 4.70.2 | MIT |
| @rollup/rollup-openharmony-arm64 | 4.70.2 | MIT |
| @rollup/rollup-win32-arm64-msvc | 4.70.2 | MIT |
| @rollup/rollup-win32-ia32-msvc | 4.70.2 | MIT |
| @rollup/rollup-win32-x64-gnu | 4.70.2 | MIT |
| @rollup/rollup-win32-x64-msvc | 4.70.2 | MIT |
| @tailwindcss/node | 4.3.5 | MIT |
| @tailwindcss/oxide | 4.3.5 | MIT |
| @tailwindcss/oxide-android-arm64 | 4.3.5 | MIT |
| @tailwindcss/oxide-darwin-arm64 | 4.3.5 | MIT |
| @tailwindcss/oxide-darwin-x64 | 4.3.5 | MIT |
| @tailwindcss/oxide-freebsd-x64 | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-arm-gnueabihf | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-arm64-gnu | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-arm64-musl | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-x64-gnu | 4.3.5 | MIT |
| @tailwindcss/oxide-linux-x64-musl | 4.3.5 | MIT |
| @tailwindcss/oxide-wasm32-wasi | 4.3.5 | MIT |
| @tailwindcss/oxide-win32-arm64-msvc | 4.3.5 | MIT |
| @tailwindcss/oxide-win32-x64-msvc | 4.3.5 | MIT |
| @tailwindcss/vite | 4.3.5 | MIT |
| @tybys/wasm-util | 0.10.3 | MIT |
| @types/babel__core | 7.20.5 | MIT |
| @types/babel__generator | 7.27.0 | MIT |
| @types/babel__template | 7.4.4 | MIT |
| @types/babel__traverse | 7.28.0 | MIT |
| @types/estree | 1.0.11 | MIT |
| @types/react | 19.3.3 | MIT |
| @types/react-dom | 19.3.0 | MIT |
| @vitejs/plugin-react | 5.2.0 | MIT |
| @webprodigies/flute | 0.1.2 | MIT |
| baseline-browser-mapping | 2.11.43 | Apache-2.0 |
| browserslist | 4.29.6 | MIT |
| caniuse-lite | 1.0.30001832 | CC-BY-4.0 |
| convert-source-map | 2.0.0 | MIT |
| cookie | 1.1.1 | MIT |
| csstype | 3.2.4 | MIT |
| debug | 4.4.3 | MIT |
| detect-libc | 2.1.2 | Apache-2.0 |
| electron-to-chromium | 1.5.504 | ISC |
| enhanced-resolve | 5.27.2 | MIT |
| esbuild | 0.28.2 | MIT |
| escalade | 3.2.0 | MIT |
| fdir | 6.5.0 | MIT |
| fsevents | 2.3.2 | MIT |
| fsevents | 2.3.3 | MIT |
| gensync | 1.0.0-beta.2 | MIT |
| graceful-fs | 4.2.12 | BlueOak-1.0.0 |
| jiti | 2.7.0 | MIT |
| js-tokens | 4.0.0 | MIT |
| jsesc | 3.1.0 | MIT |
| json5 | 2.2.3 | MIT |
| lightningcss | 1.33.0 | MPL-2.0 |
| lightningcss-android-arm64 | 1.33.0 | MPL-2.0 |
| lightningcss-darwin-arm64 | 1.33.0 | MPL-2.0 |
| lightningcss-darwin-x64 | 1.33.0 | MPL-2.0 |
| lightningcss-freebsd-x64 | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm-gnueabihf | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm64-gnu | 1.33.0 | MPL-2.0 |
| lightningcss-linux-arm64-musl | 1.33.0 | MPL-2.0 |
| lightningcss-linux-x64-gnu | 1.33.0 | MPL-2.0 |
| lightningcss-linux-x64-musl | 1.33.0 | MPL-2.0 |
| lightningcss-win32-arm64-msvc | 1.33.0 | MPL-2.0 |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 |
| lru-cache | 5.1.1 | ISC |
| magic-string | 1.4.5 | MIT |
| ms | 2.1.3 | MIT |
| nanoid | 3.3.20 | MIT |
| node-releases | 2.0.68 | MIT |
| picocolors | 1.1.1 | ISC |
| picomatch | 4.0.7 | MIT |
| playwright | 1.58.2 | Apache-2.0 |
| playwright-core | 1.58.2 | Apache-2.0 |
| postcss | 8.5.34 | MIT |
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| react-error-boundary | 6.1.5 | MIT |
| react-refresh | 0.18.0 | MIT |
| react-router | 7.18.7 | MIT |
| react-router-dom | 7.18.7 | MIT |
| rollup | 4.70.2 | MIT |
| scheduler | 0.28.0 | MIT |
| semver | 6.3.2 | ISC |
| set-cookie-parser | 2.7.3 | MIT |
| source-map-js | 1.3.0 | BSD-3-Clause |
| tailwindcss | 4.3.5 | MIT |
| tapable | 2.3.6 | MIT |
| tinyglobby | 0.2.17 | MIT |
| tslib | 2.8.1 | 0BSD |
| typescript | 5.9.3 | Apache-2.0 |
| update-browserslist-db | 1.4.0 | MIT |
| vite | 7.3.8 | MIT |
| yallist | 3.1.1 | ISC |
| zod | 4.3.6 | MIT |

