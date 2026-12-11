// R6-B cross-browser journey. Usage: node journey.mjs <chrome|edge|firefox|webkit>
// Scratch only. Starts its own CAST server on fresh data dir, port 4318. Never touches repo data.
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../..");
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\//, ""));
const BROWSER = process.argv[2];
const OUT = path.join(HERE, "out", BROWSER);
const PORT = "4318";
const BASE = `http://127.0.0.1:${PORT}`;
const SCREENS = path.join(OUT, "screens");
const DOWNLOADS = path.join(OUT, "downloads");
const DATA = path.join(OUT, "data");
if (fs.existsSync(DATA) && fs.readdirSync(DATA).length) { console.error("data dir not empty"); process.exit(2); }
for (const d of [SCREENS, DOWNLOADS, DATA]) fs.mkdirSync(d, { recursive: true });

const require = createRequire(path.join(HERE, "noop.js"));
const pw = require("playwright-core");
const AXE = path.join(HERE, "node_modules/axe-core/axe.min.js");
const synth = await import(pathToFileURL(path.join(REPO, "packages/synth/dist/index.js")).href);
const VERIFY = path.join(REPO, "packages/release-record/verify.mjs");
const EDGE = "C:/Program Files (x86)/Microsoft/EdgeCore/158.0.4370.61/msedge.exe";

const results = [];
const notes = { announcements: {}, axe: {}, a11y: {}, delete: {}, overflow: [] };
const problems = { console: [], page: [], failed: [], badApi: [] };
let phase = "journey";
function record(id, status, detail) { results.push({ id, status, detail }); console.log(`${status.padEnd(4)} ${id}  ${detail}`); }
async function step(id, fn) {
  try { record(id, "PASS", (await fn()) ?? ""); }
  catch (e) { record(id, "FAIL", String(e?.message ?? e).split("\n")[0].slice(0, 600)); }
}
const ok = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const runVerify = (f) => spawnSync(process.execPath, [VERIFY, f], { encoding: "utf8" });

let server = null;
async function startServer() {
  server = spawn("bun", ["scripts/start.mjs"], { cwd: REPO, env: { ...process.env, CAST_DATA_DIR: DATA, CAST_PORT: PORT }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let log = "";
  server.stdout.on("data", (d) => (log += d)); server.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/deliveries`)).ok) return log; } catch {} await sleep(500); }
  throw new Error("server did not start: " + log.slice(0, 300));
}
function stopServer() {
  if (!server) return;
  spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"]);
  server = null;
}
async function api(p, init) {
  const r = await fetch(BASE + p, init);
  const t = await r.text();
  if (!r.ok) throw new Error(`${init?.method ?? "GET"} ${p} -> ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : {};
}
async function raw(p, init) { const r = await fetch(BASE + p, init); return r.status; }

const launchers = {
  chrome: () => pw.chromium.launch({ channel: "chrome", headless: true }),
  edge: () => pw.chromium.launch({ executablePath: EDGE, headless: true }),
  firefox: () => pw.firefox.launch({ headless: true }),
  webkit: () => pw.webkit.launch({ headless: true }),
};
const browser = await launchers[BROWSER]();
notes.browserVersion = `${BROWSER} ${browser.version()}`;
function watch(page, tag) {
  page.on("console", (m) => m.type() === "error" && problems.console.push(`[${phase}] ${tag}: ${m.text().slice(0, 200)}`));
  page.on("pageerror", (e) => problems.page.push(`[${phase}] ${tag}: ${e}`));
  page.on("requestfailed", (r) => problems.failed.push(`[${phase}] ${tag}: ${r.url()} ${r.failure()?.errorText ?? ""}`));
  page.on("response", (r) => r.url().includes("/api/") && r.status() >= 400 && problems.badApi.push(`[${phase}] ${tag}: ${r.status()} ${r.url()}`));
}
const snap = (page, name) => page.screenshot({ path: path.join(SCREENS, name + ".png"), fullPage: true });
const body = (page) => page.innerText("body");
const files = (id) => synth.buildScenario(id).files.map((f) => ({ name: f.path.split("/").pop(), mimeType: f.format, buffer: Buffer.from(f.bytes) }));
const statusTexts = (page) => page.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert],[aria-live]')].map((e) => `${e.getAttribute("role") ?? "live"}:${e.textContent.trim().replace(/\s+/g, " ").slice(0, 160)}`).filter((s) => !/:$/.test(s)));

/* keyboard helpers: walk with Tab until the locator's element has focus */
let tabPresses = 0;
async function focusVia(page, locator, max = 700) {
  const h = await locator.first().elementHandle();
  ok(h, "target not found for keyboard focus");
  for (let i = 0; i <= max; i++) {
    if (await page.evaluate((e) => document.activeElement === e, h)) return i;
    await page.keyboard.press("Tab"); tabPresses++;
  }
  throw new Error("not reachable by Tab within " + max);
}
const activeDesc = (page) => page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName.toLowerCase()}|${e.getAttribute("aria-label") ?? e.textContent?.trim().slice(0, 40) ?? ""}` : "none"; });
async function resetFocus(page) { await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); }); }

async function createViaUi(page, { name, recipient, brief }) {
  await page.goto(`${BASE}/deliveries/new`);
  await page.fill("#name", name); await page.fill("#recipient", recipient);
  if (brief) await page.fill("#brief", brief);
  await page.getByRole("button", { name: "Create delivery" }).click();
  await page.waitForURL(/\/deliveries\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop();
}
async function importFiles(page, list) {
  await page.locator("input[type=file]").first().setInputFiles(list);
  await page.getByRole("status").filter({ hasText: /imported/ }).first().waitFor({ timeout: 30000 });
}
async function addRequirement(page, label) {
  await page.getByLabel("Deliverable name").fill(label);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText(label, { exact: true }).first().waitFor({ timeout: 10000 });
}
async function inspect(page) {
  await page.getByRole("button", { name: /^Inspect (delivery|again)$/ }).click();
  await page.getByText(/Inspected completely|Inspected with gaps|Inspection (complete|finished)|Partly inspected/i).first().waitFor({ timeout: 90000 });
  await page.getByText(/Package intelligence/).first().waitFor();
  await page.waitForFunction(() => !/Scanning.|Inspection in progress/.test(document.body.innerText), null, { timeout: 90000 });
  await sleep(600);
}
async function evaluate(page) {
  await page.getByRole("button", { name: /^(Evaluate|Re-evaluate) delivery$/ }).click();
  await page.waitForFunction(() => /Latest decision|Decision #|Evaluation #|Evaluated/i.test(document.body.innerText) || document.querySelector("[data-testid=export-status-text]"), null, { timeout: 30000 });
  await sleep(800);
}
const toggles = (page) => page.locator('button[aria-label^="Triage"], button[aria-label^="Close "]');
async function closeAll(page) {
  for (let g = 0; g < 30; g++) { const c = page.locator('button[aria-label^="Close "]'); if (!(await c.count())) return; await c.first().click(); await sleep(150); }
}
async function triageMouse(page, from, reason) {
  await closeAll(page);
  const total = await toggles(page).count();
  for (let i = from; i < total; i++) {
    await closeAll(page);
    await toggles(page).nth(i).click();
    await page.getByRole("button", { name: "Dismiss", exact: true }).first().click();
    await page.locator("textarea[id^=reason-]").first().fill(reason);
    await page.locator("form:has(textarea[id^=reason-]) button[type=submit]").first().click();
    await page.waitForFunction(() => document.querySelectorAll("textarea[id^=reason-]").length === 0, null, { timeout: 15000 });
    await sleep(300);
  }
  await closeAll(page);
  return total;
}
/** Triage toggle #idx with the keyboard only. Returns notes. */
async function triageKeyboard(page, idx, reason) {
  await closeAll(page);
  await resetFocus(page);
  const t = toggles(page).nth(idx);
  const label = await t.getAttribute("aria-label");
  const n1 = await focusVia(page, t);
  await page.keyboard.press("Enter");
  const dismiss = page.getByRole("button", { name: "Dismiss", exact: true }).first();
  await dismiss.waitFor();
  const n2 = await focusVia(page, dismiss, 30);
  await page.keyboard.press("Space");
  const pressed = await dismiss.getAttribute("aria-pressed");
  const ta = page.locator("textarea[id^=reason-]").first();
  const n3 = await focusVia(page, ta, 30);
  // reason required: try submit with empty reason first
  const submit = page.locator("form:has(textarea[id^=reason-]) button[type=submit]").first();
  const emptyDisabled = await submit.isDisabled().catch(() => false);
  const stillOpen = (await page.locator("textarea[id^=reason-]").count()) > 0;
  await page.keyboard.type(reason);
  await focusVia(page, submit, 10);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("textarea[id^=reason-]").length === 0, null, { timeout: 15000 });
  await sleep(500);
  return { label, tabsToToggle: n1, tabsToDismiss: n2, tabsToReason: n3, pressed, emptyReasonKeptFormOpen: stillOpen, emptyReasonSubmitDisabled: emptyDisabled };
}
const statusText = async (page) => (await page.locator("[data-testid=export-status-text]").innerText().catch(() => "")).trim();
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/* axe */
async function runAxe(page, label) {
  await page.addScriptTag({ path: AXE });
  const r = await page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } });
    return { violations: res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, target: v.nodes[0]?.target?.join(" ").slice(0, 120), html: v.nodes[0]?.html?.slice(0, 120) })), passes: res.passes.length, incomplete: res.incomplete.map((v) => v.id) };
  });
  notes.axe[label] = r;
  return r;
}

const VIEWPORTS = [[1440, 1000], [1280, 900], [900, 1000]];
const ids = {};
let rec, clean = {};
let ctx, page;
try {
  const startLog = await startServer();
  notes.serverStart = startLog.trim().split("\n")[0];
  ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page = await ctx.newPage();
  watch(page, "app");

  await step("J1 empty routes, 3 widths", async () => {
    let n = 0;
    for (const [w, h] of VIEWPORTS) {
      await page.setViewportSize({ width: w, height: h });
      for (const [name, url] of [["overview", "/"], ["deliveries", "/deliveries"], ["new", "/deliveries/new"], ["findings", "/findings"], ["reports", "/reports"], ["settings", "/settings"]]) {
        await page.goto(BASE + url); await sleep(500);
        const o = await overflow(page); notes.overflow.push(`${name}@${w}:${o}`);
        ok(o <= 0, `${name}@${w} overflow ${o}px`);
        await snap(page, `j1-${name}-${w}`); n++;
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    return `${n} route/width screens, no overflow`;
  });

  await step("J2 create delivery (UI)", async () => {
    ids.clean = await createViaUi(page, { name: "Aurora Refresh - clean", recipient: "Northwind Traders", brief: synth.buildScenario("consistent").delivery.brief });
    notes.announcements.afterCreate = await statusTexts(page);
    await snap(page, "j2-created-1440");
    return ids.clean;
  });

  await step("J3 import + requirements + inspect + package intelligence", async () => {
    await importFiles(page, files("consistent"));
    notes.announcements.afterImport = await statusTexts(page);
    for (const l of ["Proposal", "Estimate", "Cover"]) await addRequirement(page, l);
    await inspect(page);
    notes.announcements.afterInspect = await statusTexts(page);
    const t = await body(page);
    ok(/Package intelligence/.test(t), "no package intelligence panel");
    const d = await api(`/api/deliveries/${ids.clean}`);
    clean.findings = (d.findings ?? []).length;
    await snap(page, "j3-inspected-1440");
    for (const [w, h] of VIEWPORTS) {
      await page.setViewportSize({ width: w, height: h }); await sleep(300);
      const o = await overflow(page); notes.overflow.push(`workspace@${w}:${o}`);
      await snap(page, `j3-workspace-${w}`);
      ok(o <= 0, `workspace@${w} overflow ${o}px`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    return `${clean.findings} findings`;
  });

  await step("J4 decision before triage", async () => {
    await evaluate(page);
    clean.before = (await api(`/api/deliveries/${ids.clean}/decision`)).decision?.status;
    notes.announcements.afterEvaluate1 = await statusTexts(page);
    await snap(page, "j4-decision-before-1440");
    return `status ${clean.before}`;
  });

  await step("J5 finding triage by keyboard (2) + mouse (rest)", async () => {
    const total = await toggles(page).count();
    ok(total >= 1, "no findings to triage");
    const kb = Math.min(2, total);
    notes.triageKeyboard = [];
    for (let k = 0; k < kb; k++) notes.triageKeyboard.push(await triageKeyboard(page, k, "QA keyboard: expected in synthetic file."));
    notes.announcements.afterTriage = await statusTexts(page);
    await snap(page, "j5-after-keyboard-triage-1440");
    const rest = await triageMouse(page, kb, "QA: expected in synthetic file.");
    // persistence after reload
    await page.reload(); await sleep(1200);
    const d = await api(`/api/deliveries/${ids.clean}`);
    return `${total} findings, ${kb} by keyboard (${JSON.stringify(notes.triageKeyboard.map((x) => [x.tabsToToggle, x.emptyReasonKeptFormOpen]))}), rest by mouse; deliveryFindings=${(d.findings ?? []).length}`;
  });

  await step("J6 verify requirements + decision change to READY", async () => {
    for (const l of ["Proposal", "Estimate", "Cover"]) {
      const row = page.locator("li, tr, div").filter({ has: page.getByText(l, { exact: true }) }).filter({ has: page.getByRole("button", { name: /^Verify/ }) }).last();
      await row.getByRole("button", { name: /^Verify/ }).first().click();
      await page.getByRole("button", { name: /Suggest matches/ }).first().click();
      await page.getByRole("button", { name: "Confirm", exact: true }).first().click();
      await sleep(900);
      const close = row.getByRole("button", { name: /^Close/ });
      if (await close.count()) await close.first().click();
    }
    await evaluate(page);
    clean.after = (await api(`/api/deliveries/${ids.clean}/decision`)).decision?.status;
    notes.announcements.afterEvaluate2 = await statusTexts(page);
    await snap(page, "j6-decision-after-1440");
    ok(clean.after === "ready", `decision ${clean.after}`);
    return `decision ${clean.before} -> ${clean.after}`;
  });

  await step("J7 Release Record export + verify.mjs", async () => {
    await page.goto(`${BASE}/deliveries/${ids.clean}`);
    await page.getByRole("heading", { name: "Release record", exact: true }).waitFor(); await sleep(800);
    ok(/READY/.test(await statusText(page)), "export status not READY");
    await page.getByRole("button", { name: "Create record" }).click();
    await page.locator("[data-testid=export-panel] tbody tr").first().waitFor({ timeout: 20000 });
    notes.announcements.afterExport = await statusTexts(page);
    const dl = async (prefix) => {
      const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: new RegExp("^" + prefix) }).first().click()]);
      const t = path.join(DOWNLOADS, d.suggestedFilename()); await d.saveAs(t); return t;
    };
    const json = await dl("Download JSON"); const html = await dl("Download HTML");
    const good = runVerify(json); ok(good.status === 0, `verify exit ${good.status}`);
    const tam = path.join(DOWNLOADS, "tampered.json");
    fs.writeFileSync(tam, fs.readFileSync(json, "utf8").replace("Aurora Refresh - clean", "Aurora Refresh - clean!"));
    const bad = runVerify(tam); ok(bad.status === 1, `tampered exit ${bad.status}`);
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p2 = await c2.newPage(); const net = [];
    p2.on("request", (r) => !/^(file|data|about|blob):/.test(r.url()) && net.push(r.url()));
    await p2.goto(pathToFileURL(html).href);
    notes.recordFirstLine = (await p2.innerText("body")).trim().split("\n")[0];
    await p2.screenshot({ path: path.join(SCREENS, "j7-record-html-1280.png"), fullPage: true });
    await c2.close();
    ok(net.length === 0, "record HTML made network requests");
    rec = { id: (await api(`/api/deliveries/${ids.clean}/exports`)).exports[0].id, jsonSha: sha(fs.readFileSync(json)), htmlSha: sha(fs.readFileSync(html)) };
    return `verify real exit ${good.status}; tampered exit ${bad.status}; HTML record opens with 0 network requests, first line "${notes.recordFirstLine}"`;
  });

  await step("J8 restart persistence + integrity", async () => {
    const dbq = () => spawnSync("bun", ["-e", `import {Database} from "bun:sqlite";import fs from "node:fs";const d=process.argv[1];const f=fs.readdirSync(d).filter(x=>x.endsWith(".db")||x.endsWith(".sqlite")||x.endsWith(".sqlite3"));const db=new Database(d+"/"+f[0],{readonly:true});console.log(JSON.stringify({file:f[0],integrity:db.query("PRAGMA integrity_check").all(),fk:db.query("PRAGMA foreign_key_check").all().length}))`, DATA], { encoding: "utf8" });
    const i1 = dbq(); notes.integrityBefore = i1.stdout.trim() || i1.stderr.slice(0, 200);
    const before = (await api("/api/deliveries")).deliveries.map((d) => `${d.id}:${d.name}`).sort();
    const dec = (await api(`/api/deliveries/${ids.clean}/decision`)).decision?.status;
    stopServer(); await sleep(1500); await startServer();
    const after = (await api("/api/deliveries")).deliveries.map((d) => `${d.id}:${d.name}`).sort();
    ok(JSON.stringify(before) === JSON.stringify(after), "deliveries changed");
    ok((await api(`/api/deliveries/${ids.clean}/decision`)).decision?.status === dec, "decision changed");
    const m = Buffer.from(await (await fetch(`${BASE}/api/exports/${rec.id}/manifest.json`)).arrayBuffer());
    ok(sha(m) === rec.jsonSha, "record bytes changed");
    const f = path.join(DOWNLOADS, "after-restart.json"); fs.writeFileSync(f, m);
    ok(runVerify(f).status === 0, "verify after restart failed");
    const i2 = dbq(); notes.integrityAfterRestart = i2.stdout.trim() || i2.stderr.slice(0, 200);
    ok(/"integrity":\[\{"integrity_check":"ok"\}\]/.test(notes.integrityAfterRestart), "integrity_check not ok: " + notes.integrityAfterRestart);
    return `deliveries identical, decision ${dec}, record sha identical, verify exit 0, integrity ok`;
  });

  await step("J9 axe on routes + workspace", async () => {
    const out = [];
    for (const [name, url] of [["overview", "/"], ["deliveries", "/deliveries"], ["new", "/deliveries/new"], ["findings", "/findings"], ["reports", "/reports"], ["settings", "/settings"], ["workspace", `/deliveries/${ids.clean}`]]) {
      await page.goto(BASE + url); await sleep(900);
      const r = await runAxe(page, name);
      out.push(`${name}:${r.violations.length}`);
    }
    return out.join(" ");
  });

  await step("J10 delete dialog: keyboard, axe, escape", async () => {
    await page.goto(`${BASE}/deliveries/${ids.clean}`); await sleep(1200);
    await resetFocus(page);
    const trigger = page.getByRole("button", { name: /^Delete delivery:/ });
    const n = await focusVia(page, trigger);
    notes.delete.tabsToTrigger = n;
    await page.keyboard.press("Enter"); await sleep(400);
    notes.delete.focusOnOpen = await activeDesc(page);
    const dlg = page.getByRole("alertdialog");
    notes.delete.dialogText = (await dlg.innerText()).replace(/\s+/g, " ");
    notes.delete.dialogRole = await dlg.count();
    await snap(page, "j10-delete-dialog-1440");
    await runAxe(page, "delete-dialog");
    await page.keyboard.press("Escape"); await sleep(500);
    notes.delete.afterEscape = { dialogCount: await page.getByRole("alertdialog").count(), focus: await activeDesc(page) };
    // reopen, Tab to Delete permanently
    await trigger.focus(); await page.keyboard.press("Enter"); await sleep(300);
    await page.keyboard.press("Tab"); await sleep(100);
    notes.delete.focusAfterTab = await activeDesc(page);
    return `focusOnOpen=${notes.delete.focusOnOpen}; afterEscape=${JSON.stringify(notes.delete.afterEscape)}; afterTab=${notes.delete.focusAfterTab}`;
  });

  await step("J11 delete by keyboard, child data gone, tombstone survives", async () => {
    const pre = await api(`/api/deliveries/${ids.clean}`);
    notes.delete.preCounts = { files: (await api(`/api/deliveries/${ids.clean}/files`)).files?.length, findings: (pre.findings ?? []).length, exports: (await api(`/api/deliveries/${ids.clean}/exports`)).exports.length };
    const perm = page.getByRole("button", { name: /^Delete permanently/ });
    await focusVia(page, perm, 5);
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/deliveries$/, { timeout: 15000 }); await sleep(900);
    notes.delete.focusAfterDelete = await activeDesc(page);
    notes.delete.announcementAfterDelete = await statusTexts(page);
    notes.delete.listText = (await body(page)).replace(/\s+/g, " ").slice(0, 400);
    await snap(page, "j11-after-delete-1440");
    await runAxe(page, "after-delete");
    ok(!/Aurora Refresh - clean/.test(await body(page)), "deleted delivery still listed");
    notes.delete.apiStatus = { delivery: await raw(`/api/deliveries/${ids.clean}`), files: await raw(`/api/deliveries/${ids.clean}/files`), decision: await raw(`/api/deliveries/${ids.clean}/decision`), audit: await raw(`/api/deliveries/${ids.clean}/audit`), exportsList: await raw(`/api/deliveries/${ids.clean}/exports`) };
    const dels = (await api("/api/deletions")).deletions;
    const mine = dels.find((d) => JSON.stringify(d).includes(ids.clean));
    notes.delete.tombstone = mine ?? null; notes.delete.tombstoneCount = dels.length;
    ok(mine, "no deletion record for the delivery");
    // cannot edit/delete through app routes
    const id = mine.id ?? mine.deliveryId ?? ids.clean;
    const probe = {};
    for (const [m, p] of [["DELETE", "/api/deletions"], ["POST", "/api/deletions"], ["PATCH", "/api/deletions"], ["PUT", "/api/deletions"], ["DELETE", `/api/deletions/${id}`], ["PATCH", `/api/deletions/${id}`], ["PUT", `/api/deletions/${id}`], ["POST", `/api/deletions/${id}`], ["DELETE", `/api/deliveries/${ids.clean}`]]) {
      probe[`${m} ${p.replace(id, ":id").replace(ids.clean, ":delivery")}`] = await raw(p, { method: m, headers: { "content-type": "application/json", origin: BASE, host: `127.0.0.1:${PORT}` }, body: m === "DELETE" || m === "POST" || m === "PATCH" || m === "PUT" ? "{}" : undefined });
    }
    notes.delete.mutationProbe = probe;
    ok(Object.entries(probe).filter(([k]) => k.includes("/api/deletions")).every(([, s]) => s >= 400), "a /api/deletions mutation succeeded: " + JSON.stringify(probe));
    const after = (await api("/api/deletions")).deletions;
    ok(JSON.stringify(after.find((d) => JSON.stringify(d).includes(ids.clean))) === JSON.stringify(mine), "tombstone changed after mutation probes");
    // DB level: no child rows for the delivery, integrity
    const q = spawnSync("bun", ["-e", `import {Database} from "bun:sqlite";import fs from "node:fs";const d=process.argv[1],id=process.argv[2];const f=fs.readdirSync(d).find(x=>/\\.(db|sqlite3?)$/.test(x));const db=new Database(d+"/"+f,{readonly:true});const tabs=db.query("select name from sqlite_master where type='table'").all().map(t=>t.name);const out={};for(const t of tabs){const cols=db.query("pragma table_info("+t+")").all().map(c=>c.name);if(cols.includes("delivery_id")){out[t]=db.query("select count(*) c from "+t+" where delivery_id=?").get(id).c}else if(t==="deliveries"){out[t]=db.query("select count(*) c from deliveries where id=?").get(id).c}}out._integrity=db.query("PRAGMA integrity_check").all();console.log(JSON.stringify(out))`, DATA, ids.clean], { encoding: "utf8" });
    notes.delete.dbRows = q.stdout.trim() || q.stderr.slice(0, 300);
    return `delivery->${notes.delete.apiStatus.delivery}; tombstone present (${notes.delete.tombstoneCount} total); focusAfter=${notes.delete.focusAfterDelete}; dbRows=${notes.delete.dbRows}`;
  });

  await step("J12 axe error states", async () => {
    phase = "error-states";
    const out = [];
    await page.goto(`${BASE}/deliveries/00000000-0000-4000-8000-000000000000`); await sleep(1200);
    notes.a11y.missingDeliveryText = (await body(page)).replace(/\s+/g, " ").slice(0, 300);
    notes.a11y.missingDeliveryStatus = await statusTexts(page);
    await snap(page, "j12-missing-delivery-1440");
    out.push("missing-delivery:" + (await runAxe(page, "missing-delivery")).violations.length);
    await page.goto(`${BASE}/no/such/route`); await sleep(800);
    await snap(page, "j12-unknown-route-1440");
    out.push("unknown-route:" + (await runAxe(page, "unknown-route")).violations.length);
    await page.goto(`${BASE}/deliveries/new`); await sleep(500);
    await page.getByRole("button", { name: "Create delivery" }).click(); await sleep(700);
    notes.a11y.emptySubmit = { text: (await body(page)).replace(/\s+/g, " ").slice(0, 300), status: await statusTexts(page), focus: await activeDesc(page) };
    await snap(page, "j12-create-validation-1440");
    out.push("create-validation:" + (await runAxe(page, "create-validation")).violations.length);
    // bad upload error state
    const id = await createViaUi(page, { name: "Bad upload probe", recipient: "Nobody" });
    await page.locator("input[type=file]").first().setInputFiles([{ name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) }, { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ\x90\x00fake") }]);
    await sleep(2500);
    notes.a11y.badUploadStatus = await statusTexts(page);
    await snap(page, "j12-bad-upload-1440");
    out.push("bad-upload:" + (await runAxe(page, "bad-upload")).violations.length);
    // clean up: delete this probe delivery by API (own data)
    await fetch(`${BASE}/api/deliveries/${id}`, { method: "DELETE", headers: { "content-type": "application/json", origin: BASE }, body: "{}" });
    phase = "journey";
    return out.join(" ");
  });

  await step("J14 axe empty-state links (rest + hover)", async () => {
    const out = [];
    for (const [name, url] of [["findings-empty", "/findings"], ["reports-empty", "/reports"], ["deliveries-empty", "/deliveries"]]) {
      await page.goto(BASE + url); await sleep(900);
      await page.mouse.move(2, 2);
      const r1 = await runAxe(page, name + "-rest");
      const link = page.locator("main a").last();
      let h = "n/a";
      if (await link.count()) { await link.hover(); await sleep(300); h = String((await runAxe(page, name + "-hover")).violations.length); }
      out.push(`${name}: rest ${r1.violations.length} hover ${h}`);
    }
    return out.join("; ");
  });

  await step("J13 skip link + route announcer + keyboard order", async () => {
    await page.goto(BASE + "/"); await sleep(800);
    await resetFocus(page);
    await page.keyboard.press("Tab");
    notes.a11y.firstTab = await activeDesc(page);
    await page.keyboard.press("Enter"); await sleep(200);
    notes.a11y.afterSkip = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
    await page.getByRole("link", { name: /Deliveries/ }).first().click(); await sleep(500);
    notes.a11y.routeFocus = await activeDesc(page);
    notes.a11y.routeAnnouncer = await page.locator("[data-testid=route-announcer]").innerText().catch(() => "");
    notes.a11y.title = await page.title();
    return `firstTab=${notes.a11y.firstTab}; skipTarget=${notes.a11y.afterSkip}; routeFocus=${notes.a11y.routeFocus}; announcer="${notes.a11y.routeAnnouncer}"`;
  });
} catch (e) {
  record("SETUP", "FAIL", String(e?.stack ?? e).split("\n").slice(0, 3).join(" | "));
} finally {
  await browser.close().catch(() => {});
  stopServer();
}
const failed = results.filter((r) => r.status === "FAIL").length;
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ browser: notes.browserVersion, results, problems, notes, ids, clean, tabPresses }, null, 2));
const cnt = Object.fromEntries(Object.entries(problems).map(([k, v]) => [k, [v.filter((x) => x.startsWith("[journey]")).length, v.filter((x) => !x.startsWith("[journey]")).length]]));
console.log(`\n${notes.browserVersion}: ${results.filter((r) => r.status === "PASS").length} pass, ${failed} fail; problems [journey, induced-error-states]:`, JSON.stringify(cnt));
process.exit(failed ? 1 : 0);
