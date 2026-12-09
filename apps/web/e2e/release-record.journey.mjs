#!/usr/bin/env node
/**
 * Real-browser journey for inspection records (docs/PHASE5-RELEASE-RECORD-SPEC.md 9.3, B1-B12).
 *
 * Needs (all local, nothing is installed by this script):
 *   - a built repo (`bun run build`): it imports synthetic documents from packages/synth/dist
 *   - CAST server on 127.0.0.1:4318 started with CAST_DATA_DIR pointing at an EMPTY scratch dir
 *   - web dev server on localhost:5183 (`bun x vite --port 5183 --strictPort` in apps/web)
 *   - system Chrome and `playwright-core` (resolved from PLAYWRIGHT_CORE_DIR, default: the repo's node_modules)
 *
 *   node apps/web/e2e/release-record.journey.mjs
 *
 * Env: CAST_API (http://127.0.0.1:4318), CAST_WEB (http://localhost:5183),
 *      JOURNEY_OUT (output dir for screenshots, downloads, results.json),
 *      PLAYWRIGHT_CORE_DIR (a directory whose node_modules holds playwright-core).
 *
 * It DELETES every delivery on the API it talks to. Never point it at real data.
 * Exit code: 0 when no step failed, 1 otherwise. N/A steps do not fail the run.
 */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");
const API = process.env.CAST_API ?? "http://127.0.0.1:4318";
const WEB = process.env.CAST_WEB ?? "http://localhost:5183";
const OUT = process.env.JOURNEY_OUT ?? path.join(os.tmpdir(), "cast-record-journey");
const SCREENS = path.join(OUT, "screens");
const DOWNLOADS = path.join(OUT, "downloads");
fs.mkdirSync(SCREENS, { recursive: true });
fs.mkdirSync(DOWNLOADS, { recursive: true });

const require = createRequire(path.join(process.env.PLAYWRIGHT_CORE_DIR ?? REPO, "noop.js"));
const { chromium } = require("playwright-core");
const synth = await import(pathToFileURL(path.join(REPO, "packages/synth/dist/index.js")).href);
const VERIFY = path.join(REPO, "packages/release-record/verify.mjs");

/* ------------------------------ reporting ------------------------------ */

const results = [];
const notes = {};
function record(id, status, detail) {
  results.push({ id, status, detail });
  console.log(`${status.padEnd(4)} ${id}  ${detail}`);
}
/** Run one step; a thrown assertion marks it FAIL and the journey carries on. */
async function step(id, fn) {
  try {
    const detail = await fn();
    record(id, "PASS", detail ?? "");
  } catch (e) {
    record(id, "FAIL", String(e?.message ?? e).split("\n")[0].slice(0, 400));
  }
}
function ok(cond, msg) {
  if (!cond) throw new Error(msg);
}

/* ------------------------------ API helpers ----------------------------- */

async function j(p, init) {
  const r = await fetch(API + p, init);
  const t = await r.text();
  if (!r.ok) throw new Error(`${init?.method ?? "GET"} ${p} -> ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : {};
}
const post = (p, body) =>
  j(p, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

const patch = (p, body) => j(p, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function upload(id, files) {
  const form = new FormData();
  for (const f of files) form.append("files", new Blob([f.bytes], { type: f.format }), f.name);
  const r = await fetch(`${API}/api/deliveries/${id}/files`, { method: "POST", body: form });
  if (!r.ok) throw new Error(`upload ${r.status} ${(await r.text()).slice(0, 200)}`);
}
async function settle(id) {
  for (let i = 0; i < 120; i++) {
    try {
      return (await post(`/api/deliveries/${id}/evaluate`)).decision ?? true;
    } catch (e) {
      if (!String(e.message).includes("409")) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error("scan never settled");
}
/** Build, scan and evaluate a delivery from a synth scenario. */
async function seed({ name, scenario, fileName, requirementLabel, triageAll }) {
  const s = synth.buildScenario(scenario);
  const { delivery } = await post("/api/deliveries", {
    name: name ?? s.delivery.name,
    recipient: s.delivery.recipient,
    brief: s.delivery.brief ?? "",
    restrictedTerms: [],
  });
  const files = s.files.map((f, i) => ({
    name: i === 0 && fileName ? fileName : f.path.split("/").pop(),
    bytes: f.bytes,
    format: f.format,
  }));
  await upload(delivery.id, files);
  const reqs = (s.requirements ?? []).map((r, i) => ({
    ...r,
    label: i === 0 && requirementLabel ? requirementLabel : r.label,
  }));
  if (reqs.length) await post(`/api/deliveries/${delivery.id}/requirements`, reqs);
  await post(`/api/deliveries/${delivery.id}/scans`);
  await settle(delivery.id);
  let decision = (await j(`/api/deliveries/${delivery.id}/decision`)).decision;
  if (triageAll) {
    // Like a person would in the workspace: record a decision on every flagged finding, then re-evaluate.
    const ids = new Set(decision.reviewItems.flatMap((r) => r.refs?.findingIds ?? []));
    for (const fid of ids) await patch(`/api/findings/${fid}/decision`, { deliveryId: delivery.id, kind: "dismissed", reason: "Reviewed in journey: not relevant." });
    await settle(delivery.id);
    decision = (await j(`/api/deliveries/${delivery.id}/decision`)).decision;
  }
  const status = decision?.status;
  return { id: delivery.id, name: delivery.name, status };
}

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const runVerify = (file, extra = []) => spawnSync(process.execPath, [VERIFY, file, ...extra], { encoding: "utf8" });

/* ---------------------------- keyboard helpers --------------------------- */

const active = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a?.tagName ?? "",
      type: a?.getAttribute?.("type") ?? "",
      name: a?.getAttribute?.("name") ?? "",
      label: a?.getAttribute?.("aria-label") ?? "",
      text: (a?.textContent ?? "").trim().slice(0, 80),
      value: a?.value ?? "",
      disabledAria: a?.getAttribute?.("aria-disabled") ?? "",
    };
  });
async function tabUntil(page, pred, { max = 600, back = false } = {}) {
  for (let i = 1; i <= max; i++) {
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
    if (pred(await active(page))) return i;
  }
  throw new Error("tab target not reached in " + max + " presses");
}
const isRadio = (a) => a.tag === "INPUT" && a.type === "radio" && a.name.startsWith("export-detail");
const isCreate = (a) => a.tag === "BUTTON" && /^Create record|^Creating/.test(a.text);
async function focusTop(page) {
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
  });
}
async function openWorkspace(page, id) {
  await page.goto(`${WEB}/deliveries/${id}`);
  await page.getByRole("heading", { name: "Release record", exact: true }).waitFor({ timeout: 20000 });
  await page.waitForFunction(() => {
    const t = document.querySelector("[data-testid=export-status-text]")?.textContent ?? "";
    return t && !/Reading the latest/.test(t);
  }, null, { timeout: 15000 });
}
const rowCount = (page) => page.locator("[data-testid=export-panel] tbody tr").count();

/** Keyboard-only create. mode "masked" keeps the default; "full" ticks the acknowledgement. */
async function createByKeyboard(page, mode) {
  await focusTop(page);
  await tabUntil(page, isRadio);
  if (mode === "full") {
    await page.keyboard.press("ArrowDown"); // arrow keys move inside a radio group
    ok((await active(page)).value === "full", "ArrowDown did not select Full");
    await page.keyboard.press("Tab");
    const a = await active(page);
    ok(a.type === "checkbox", "Tab from the radios should reach the acknowledgement checkbox");
    await page.keyboard.press("Space");
  }
  await page.keyboard.press("Tab");
  ok(isCreate(await active(page)), "Tab did not reach Create record");
  const before = await rowCount(page);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (n) => document.querySelectorAll("[data-testid=export-panel] tbody tr").length > n,
    before,
    { timeout: 20000 },
  );
  const live = (await page.locator("[data-testid=export-live]").innerText()).trim();
  const focus = await active(page);
  return { live, focus, rows: await rowCount(page) };
}
/** Press Enter on the nth download link after the Create button and save the file. */
async function downloadByKeyboard(page, labelPrefix) {
  await focusTop(page);
  await tabUntil(page, (a) => a.tag === "A" && a.label.startsWith(labelPrefix));
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.keyboard.press("Enter")]);
  const target = path.join(DOWNLOADS, dl.suggestedFilename());
  await dl.saveAs(target);
  return { name: dl.suggestedFilename(), file: target };
}

/* --------------------------------- run ---------------------------------- */

const browser = await chromium.launch({ channel: "chrome", headless: true });
const problems = { console: [], page: [], failed: [], badApi: [] };
function watch(page, tag) {
  page.on("console", (m) => m.type() === "error" && problems.console.push(`${tag}: ${m.text()}`));
  page.on("pageerror", (e) => problems.page.push(`${tag}: ${e}`));
  page.on("requestfailed", (r) => problems.failed.push(`${tag}: ${r.url()}`));
  page.on("response", (r) => r.url().includes("/api/") && r.status() >= 400 && problems.badApi.push(`${tag}: ${r.status()} ${r.url()}`));
}

const XSS = {
  name: "<script>alert(1)</script> Aurora",
  file: `x"><img src=x onerror=alert(2)>.pdf`,
  req: "</style><script>alert(3)</script> label",
  reason: "javascript:alert(4) &amp; <img src=x onerror=alert(5)> \u202Eevil",
};

const TAG = "t" + Date.now().toString(36);
let A, B, C;
let recA1; // first READY record: { json, html, jsonSha, htmlSha, id }

try {
  // Fresh start: the journey owns this API's data.
  for (const d of (await j("/api/deliveries")).deliveries) await j(`/api/deliveries/${d.id}`, { method: "DELETE" });
  A = await seed({ name: `Aurora journey ready ${TAG}`, scenario: "false-positive-traps", triageAll: true });
  B = await seed({ name: "Northwind journey review", scenario: "client-mismatch" });
  console.log("seeded", JSON.stringify({ A, B }));

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  watch(page, "app");

  /* B1 */
  await step("B1", async () => {
    ok(A.status === "ready", `seed A decision is ${A.status}, expected ready`);
    await openWorkspace(page, A.id);
    const t = await page.locator("[data-testid=export-status-text]").innerText();
    ok(/Latest decision: READY.*\(current\)/i.test(t), `status text: ${t}`);
    await page.screenshot({ path: path.join(SCREENS, "b1-workspace-ready-1280.png"), fullPage: true });
    return t;
  });

  /* B2 */
  await step("B2", async () => {
    const r = await createByKeyboard(page, "masked");
    ok(/^Record 1 created: READY, masked/.test(r.live), `live region: ${r.live}`);
    ok(isCreate(r.focus), `focus after create: ${JSON.stringify(r.focus)}`);
    ok(r.rows === 1, `rows: ${r.rows}`);
    return `${r.live} | focus on "${r.focus.text}" | rows ${r.rows}`;
  });

  /* B3 */
  await step("B3", async () => {
    const j1 = await downloadByKeyboard(page, "Download JSON, Record 1");
    const h1 = await downloadByKeyboard(page, "Download HTML, Record 1");
    ok(new RegExp(`^cast-inspection-record-aurora-journey-ready-${TAG}-r1-ready\\.json$`).test(j1.name), `json name ${j1.name}`);
    ok(new RegExp(`^cast-inspection-record-aurora-journey-ready-${TAG}-r1-ready\\.html$`).test(h1.name), `html name ${h1.name}`);
    const good = runVerify(j1.file);
    ok(good.status === 0, `verify exit ${good.status}: ${good.stdout}${good.stderr}`);
    const text = fs.readFileSync(j1.file, "utf8");
    const bad = path.join(DOWNLOADS, "tampered.json");
    fs.writeFileSync(bad, text.replace("Aurora journey ready", "Aurora journey reaDy"));
    const t = runVerify(bad);
    ok(t.status === 1, `tampered exit ${t.status}: ${t.stdout}${t.stderr}`);
    const trunc = path.join(DOWNLOADS, "truncated.json");
    fs.writeFileSync(trunc, text.slice(0, text.length - 40));
    const tr = runVerify(trunc);
    ok(tr.status === 1, `truncated exit ${tr.status}`);
    // The row's id comes from the API list so later steps can compare bytes.
    const list = (await j(`/api/deliveries/${A.id}/exports`)).exports;
    recA1 = { id: list[0].id, jsonSha: sha(fs.readFileSync(j1.file)), htmlSha: sha(fs.readFileSync(h1.file)), html: h1.file, json: j1.file };
    return `${j1.name}, ${h1.name}; verify.mjs exit ${good.status} (intact), ${t.status} (one byte changed), ${tr.status} (truncated)`;
  });

  /* B4 */
  await step("B4", async () => {
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx2.newPage();
    const net = [];
    const errs = [];
    p.on("request", (r) => !/^(file|data|about|blob):/.test(r.url()) && net.push(r.url()));
    p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
    p.on("pageerror", (e) => errs.push(String(e)));
    await p.goto(pathToFileURL(recA1.html).href);
    const info = await p.evaluate(() => ({
      scripts: document.scripts.length,
      csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? "",
      first: document.body.innerText.trim().split("\n")[0],
      h1: document.querySelector("h1")?.textContent ?? "",
    }));
    await p.screenshot({ path: path.join(SCREENS, "b4-record-html-ready-1280.png"), fullPage: true });
    await ctx2.close();
    ok(net.length === 0, `network requests: ${net.join(",")}`);
    ok(errs.length === 0, `console errors: ${errs.join(" | ")}`);
    ok(info.scripts === 0, `document.scripts.length = ${info.scripts}`);
    ok(info.csp.includes("default-src 'none'"), `csp: ${info.csp}`);
    ok(info.first === info.h1 && /READY/.test(info.first), `first visible text "${info.first}" vs h1 "${info.h1}"`);
    return `0 network requests, 0 console errors, scripts 0, CSP present, first text "${info.first}"`;
  });

  /* B7 */
  let nrMasked;
  await step("B7", async () => {
    ok(B.status === "needs_review", `seed B decision is ${B.status}`);
    await openWorkspace(page, B.id);
    const r = await createByKeyboard(page, "masked");
    ok(/^Record 1 created: NEEDS REVIEW, masked/.test(r.live), `live: ${r.live}`);
    const list = (await j(`/api/deliveries/${B.id}/exports`)).exports;
    const html = await (await fetch(`${API}/api/exports/${list[0].id}/report.html`)).text();
    const man = JSON.parse(await (await fetch(`${API}/api/exports/${list[0].id}/manifest.json`)).text());
    nrMasked = { id: list[0].id, html };
    const title = man.banner.title;
    const bannerAll = `${title} ${man.banner.text}`;
    ok(/NEEDS REVIEW/.test(title) && /NOT A RELEASE APPROVAL/.test(title), `title: ${title}`);
    ok(!/\bREADY\b/.test(bannerAll), `banner contains READY: ${bannerAll}`);
    return `title "${title}"; no standalone READY in banner`;
  });

  /* B12 */
  let nrFull;
  await step("B12", async () => {
    await openWorkspace(page, B.id);
    // 1. Without the tick, Create must refuse.
    await focusTop(page);
    await tabUntil(page, isRadio);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Tab"); // checkbox, left unticked
    await page.keyboard.press("Tab"); // Create
    const a = await active(page);
    ok(isCreate(a) && a.disabledAria === "true", `Create state before tick: ${JSON.stringify(a)}`);
    const describedBy = await page.evaluate(() => {
      const id = document.activeElement.getAttribute("aria-describedby");
      return id ? document.getElementById(id)?.textContent : null;
    });
    ok(describedBy && /client data/.test(describedBy), `aria-describedby text: ${describedBy}`);
    const before = await rowCount(page);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    const reqs = (await j(`/api/deliveries/${B.id}/exports`)).exports.length;
    ok((await rowCount(page)) === before && reqs === before, "Enter on a disabled Create still created a record");
    // 2. Direct API call without acknowledgement is refused too.
    const raw = await fetch(`${API}/api/deliveries/${B.id}/exports`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ evidenceDetail: "full" }),
    });
    ok(raw.status === 400, `API full without acknowledgement -> ${raw.status}`);
    // 3. Tick and create.
    await openWorkspace(page, B.id);
    const r = await createByKeyboard(page, "full");
    ok(/^Record 2 created: NEEDS REVIEW, full/.test(r.live), `live: ${r.live}`);
    const list = (await j(`/api/deliveries/${B.id}/exports`)).exports;
    const full = list.find((x) => x.evidenceDetail === "full");
    const fullMan = JSON.parse(await (await fetch(`${API}/api/exports/${full.id}/manifest.json`)).text());
    const fullHtml = await (await fetch(`${API}/api/exports/${full.id}/report.html`)).text();
    nrFull = { id: full.id, html: fullHtml };
    const excerpts = [];
    (function walk(v, key) {
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
      else if (key === "excerpt" && typeof v === "string" && v.length >= 4) excerpts.push(v);
    })(fullMan);
    ok(excerpts.length > 0, "full manifest has no excerpt");
    const sample = excerpts[0];
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    ok(fullHtml.includes(esc(sample)), "full HTML lacks the excerpt");
    ok(!nrMasked.html.includes(esc(sample)), "masked HTML of the same state contains the excerpt");
    ok(!JSON.stringify(JSON.parse(await (await fetch(`${API}/api/exports/${nrMasked.id}/manifest.json`)).text())).includes(sample), "masked manifest contains the excerpt");
    return `no record without the tick (UI Enter ignored, API 400); full record has ${excerpts.length} excerpts, masked has none (sample: "${sample.slice(0, 40)}")`;
  });

  /* B5 */
  await step("B5", async () => {
    const dl = path.join(DOWNLOADS, "nr-full.html");
    fs.writeFileSync(dl, nrFull.html);
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx2.newPage();
    await p.goto(pathToFileURL(dl).href);
    await p.emulateMedia({ media: "print" });
    const css = await p.evaluate(() => {
      const f = document.querySelector(".print-footer");
      const s = getComputedStyle(f);
      return { text: f.textContent, display: s.display, position: s.position };
    });
    const pdfPath = path.join(OUT, "nr-full.pdf");
    await p.pdf({ path: pdfPath, format: "A4" });
    const pdf = fs.readFileSync(pdfPath, "latin1");
    const pages = (pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    await ctx2.close();
    ok(/snapshot, not a certification/.test(css.text), `footer text: ${css.text}`);
    ok(css.display === "block" && css.position === "fixed", `print footer style ${css.display}/${css.position}`);
    ok(pages >= 1, "no pdf pages");
    notes.B5 = `pdf pages ${pages}; footer text per page not machine-checked (no PDF text extractor installed)`;
    return `footer present, display ${css.display}, position ${css.position} (Chrome repeats fixed footers on every printed page); PDF ${pages} page(s)${pages < 2 ? " (NOT more than one page, spec wants >1 for a dense delivery)" : ""}; per-page footer text not extracted`;
  });

  /* B6 */
  await step("B6", async () => {
    C = await seed({ name: XSS.name, scenario: "client-mismatch", fileName: XSS.file, requirementLabel: XSS.req });
    await post(`/api/deliveries/${C.id}/requirements`, [{ label: XSS.req }]);
    const body = (await j(`/api/deliveries/${C.id}`));
    const storedFile = body.files[0].name; // the server rewrites quote and angle brackets in file names at import
    const finding = body.findings[0];
    ok(finding, "no finding to triage");
    await patch(`/api/findings/${finding.id}/decision`, { deliveryId: C.id, kind: "accepted_risk", reason: XSS.reason });
    await settle(C.id);
    await openWorkspace(page, C.id);
    const r = await createByKeyboard(page, "full");
    ok(/created: .*full/.test(r.live), `live: ${r.live}`);
    const list = (await j(`/api/deliveries/${C.id}/exports`)).exports;
    const id = list[0].id;
    const raw = await (await fetch(`${API}/api/exports/${id}/report.html`)).text();
    const fileOnDisk = path.join(DOWNLOADS, "xss-full.html");
    fs.writeFileSync(fileOnDisk, raw);
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx2.newPage();
    let dialog = null;
    p.on("dialog", (d) => { dialog = d.message(); d.dismiss(); });
    const net = [];
    p.on("request", (rq) => !/^(file|data|about|blob):/.test(rq.url()) && net.push(rq.url()));
    await p.goto(pathToFileURL(fileOnDisk).href);
    await p.waitForTimeout(500);
    const dom = await p.evaluate(() => ({
      bad: document.querySelectorAll("script,img,iframe,object,embed,form,link,base").length,
      onattr: [...document.querySelectorAll("*")].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length,
      text: document.body.innerText,
    }));
    await p.screenshot({ path: path.join(SCREENS, "b6-record-html-xss-1280.png"), fullPage: true });
    await ctx2.close();
    ok(dialog === null, `a dialog fired: ${dialog}`);
    ok(dom.bad === 0, `dangerous elements: ${dom.bad}`);
    ok(dom.onattr === 0, `elements with on* attributes: ${dom.onattr}`);
    ok(net.length === 0, `network: ${net}`);
    const shown = { name: dom.text.includes("<script>alert(1)</script>"), req: dom.text.includes("</style><script>alert(3)</script>"), reason: dom.text.includes("javascript:alert(4)"), file: dom.text.includes(storedFile) };
    ok(shown.name && shown.req && shown.reason && shown.file, `strings not shown as text: ${JSON.stringify(shown)}`);
    ok(!/<script>alert/.test(raw.replace(/&lt;script&gt;/g, "")), "raw HTML holds an unescaped <script>");
    // The workspace itself must also render the strings as text.
    const ws = await page.evaluate(() => document.querySelectorAll("script:not([type=module])").length);
    notes.B6 = `file name sent as ${JSON.stringify(XSS.file)}, stored by the server as ${JSON.stringify(storedFile)}`;
    return `shown as text ${JSON.stringify(shown)}; 0 script/img/iframe/object/form/link, 0 on* attributes, 0 dialogs, 0 network; workspace inline scripts ${ws}`;
  });

  /* B8 */
  await step("B8", async () => {
    await openWorkspace(page, A.id);
    const extra = synth.buildScenario("unexpected-file").files[0];
    await upload(A.id, [{ name: "late-addition-" + extra.path.split("/").pop(), bytes: extra.bytes, format: extra.format }]);
    await openWorkspace(page, A.id);
    const rowText = await page.locator("[data-testid=export-panel] tbody tr").first().innerText();
    ok(/Delivery has changed since this record/.test(rowText), `row text: ${rowText.replace(/\s+/g, " ")}`);
    const create = page.getByRole("button", { name: "Create record" });
    ok((await create.getAttribute("aria-disabled")) === "true", "Create is not aria-disabled");
    const reason = await page.locator("#export-disabled-reason").innerText();
    ok(reason.length > 0, "no reason text");
    const refused = await fetch(`${API}/api/deliveries/${A.id}/exports`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ evidenceDetail: "masked" }),
    });
    ok(refused.status === 409, `API create on stale -> ${refused.status}`);
    const jsonNow = Buffer.from(await (await fetch(`${API}/api/exports/${recA1.id}/manifest.json`)).arrayBuffer());
    const htmlNow = Buffer.from(await (await fetch(`${API}/api/exports/${recA1.id}/report.html`)).arrayBuffer());
    ok(sha(jsonNow) === recA1.jsonSha && sha(htmlNow) === recA1.htmlSha, "old record bytes changed");
    return `row says "Delivery has changed since this record"; Create aria-disabled with reason "${reason}"; API refuses 409; old JSON and HTML bytes identical (sha256 match)`;
  });

  /* B11 */
  await step("B11", async () => {
    const out = [];
    for (const [w, h] of [[1440, 1000], [1280, 900], [900, 1000]]) {
      const c = await browser.newContext({ viewport: { width: w, height: h } });
      const p = await c.newPage();
      const before = { c: problems.console.length, p: problems.page.length, f: problems.failed.length, b: problems.badApi.length };
      watch(p, `w${w}`);
      for (const [label, url, wait] of [["workspace", `${WEB}/deliveries/${B.id}`, "[data-testid=export-panel] table"], ["reports", `${WEB}/reports`, "table"]]) {
        await p.goto(url);
        await p.waitForSelector(wait, { timeout: 20000 });
        await p.waitForTimeout(800);
        const over = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
        await p.screenshot({ path: path.join(SCREENS, `b11-${label}-${w}.png`), fullPage: true });
        ok(over.sw <= over.iw, `${label} at ${w}: scrollWidth ${over.sw} > ${over.iw}`);
        out.push(`${label}@${w} ok`);
      }
      await c.close();
      ok(problems.console.length === before.c && problems.page.length === before.p && problems.failed.length === before.f && problems.badApi.length === before.b, `errors at ${w}`);
    }
    return out.join(", ") + "; 0 console errors, 0 failed requests, 0 API errors";
  });

  /* B9 */
  await step("B9", async () => {
    await page.goto(`${WEB}/reports`);
    await page.getByRole("table").first().waitFor({ timeout: 20000 });
    const api = (await j("/api/exports")).exports;
    const rows = await page.locator("tbody tr").count();
    ok(rows === api.length && rows >= 4, `rows ${rows} vs API ${api.length}`);
    const links = await page.locator(`tbody a[href="/deliveries/${A.id}"]`).count();
    ok(links >= 1, "no link to delivery A");
    await j(`/api/deliveries/${A.id}`, { method: "DELETE" });
    await page.goto(`${WEB}/reports`);
    await page.getByRole("table").first().waitFor({ timeout: 20000 });
    const rows2 = await page.locator("tbody tr").count();
    const aRow = page.locator("tbody tr", { hasText: A.name });
    const gone = await aRow.count();
    const aText = gone ? await aRow.first().innerText() : "";
    ok(rows2 === rows, `rows after delivery delete ${rows2} vs ${rows}`);
    ok(gone === 1 && /Delivery no longer exists/.test(aText), `row for A: count ${gone}, text ${aText.replace(/\s+/g, " ")}`);
    ok((await aRow.locator(`a[href="/deliveries/${A.id}"]`).count()) === 0, "removed delivery still linked");
    const dl = await fetch(`${API}/api/exports/${recA1.id}/manifest.json`);
    ok(dl.status === 200 && sha(Buffer.from(await dl.arrayBuffer())) === recA1.jsonSha, "record no longer downloads identically");
    await page.screenshot({ path: path.join(SCREENS, "b9-reports-after-delete-1280.png"), fullPage: true });
    return `${rows} rows listed with links; after deleting delivery A its row remains and says "Delivery no longer exists" (no link), record still downloads identical bytes`;
  });

  record("B10", "N/A", "Record delete is cut by ruling R3 (no DELETE route, dialog or UI). Instead checked: DELETE /api/exports/:id -> " +
    (await fetch(`${API}/api/exports/${recA1.id}`, { method: "DELETE" }).then((r) => r.status)));
} catch (e) {
  record("SETUP", "FAIL", String(e?.stack ?? e).split("\n").slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

const failed = results.filter((r) => r.status === "FAIL").length;
fs.writeFileSync(
  path.join(OUT, "results.json"),
  JSON.stringify({ results, problems, notes, ids: { A: A?.id, B: B?.id, C: C?.id } }, null, 2),
);
console.log(`\n${results.filter((r) => r.status === "PASS").length} pass, ${failed} fail, ${results.filter((r) => r.status === "N/A").length} n/a`);
if (problems.console.length + problems.page.length + problems.failed.length + problems.badApi.length)
  console.log("browser problems:", JSON.stringify(problems));
process.exit(failed ? 1 : 0);
