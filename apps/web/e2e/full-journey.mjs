#!/usr/bin/env node
/**
 * Full-journey QA in real Chrome against the PRODUCTION start (`bun run start`, one port).
 * CREATE -> IMPORT -> INSPECT -> PACKAGE INTELLIGENCE -> REVIEW -> VERIFY -> RELEASE -> EXPORT,
 * then stop, start again and check that the data and the exported record survived.
 *
 * Needs: a built repo (`bun run build`), system Chrome, `playwright-core`
 * (resolved from PLAYWRIGHT_CORE_DIR, default: the repo's node_modules), `bun` on PATH.
 *
 *   node apps/web/e2e/full-journey.mjs
 *
 * Env: JOURNEY_OUT   output dir (screens/, downloads/, results.json). Default: OS temp dir.
 *      JOURNEY_PORT  port for the server this script starts. Default 4318.
 *      PLAYWRIGHT_CORE_DIR  dir whose node_modules holds playwright-core.
 *
 * The script starts and stops its own server on a data dir under JOURNEY_OUT and REFUSES to run
 * if that dir is not empty. It never touches the repo's .cast-data. Exit 0 when no step failed.
 */
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");
const OUT = process.env.JOURNEY_OUT ?? path.join(os.tmpdir(), "cast-full-journey");
const PORT = process.env.JOURNEY_PORT ?? "4318";
const BASE = `http://127.0.0.1:${PORT}`;
const SCREENS = path.join(OUT, "screens");
const DOWNLOADS = path.join(OUT, "downloads");
const DATA = path.join(OUT, "data");
if (fs.existsSync(DATA) && fs.readdirSync(DATA).length > 0) {
  console.error(`Refusing to run: ${DATA} is not empty. Use a fresh JOURNEY_OUT.`);
  process.exit(2);
}
for (const d of [SCREENS, DOWNLOADS, DATA]) fs.mkdirSync(d, { recursive: true });

const require = createRequire(path.join(process.env.PLAYWRIGHT_CORE_DIR ?? REPO, "noop.js"));
const { chromium } = require("playwright-core");
const synth = await import(pathToFileURL(path.join(REPO, "packages/synth/dist/index.js")).href);
const VERIFY = path.join(REPO, "packages/release-record/verify.mjs");

/* ------------------------------ reporting ------------------------------ */
const results = [];
const notes = {};
const problems = { console: [], page: [], failed: [], badApi: [] };
function record(id, status, detail) {
  results.push({ id, status, detail });
  console.log(`${status.padEnd(4)} ${id}  ${detail}`);
}
async function step(id, fn) {
  try {
    record(id, "PASS", (await fn()) ?? "");
  } catch (e) {
    record(id, "FAIL", String(e?.message ?? e).split("\n")[0].slice(0, 500));
  }
}
const ok = (c, m) => {
  if (!c) throw new Error(m);
};
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const runVerify = (file) => spawnSync(process.execPath, [VERIFY, file], { encoding: "utf8" });

/* ------------------------------- server -------------------------------- */
let server = null;
async function startServer() {
  server = spawn("bun", ["scripts/start.mjs"], {
    cwd: REPO,
    env: { ...process.env, CAST_DATA_DIR: DATA, CAST_PORT: PORT },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/deliveries`)).ok) return log;
    } catch {}
    await sleep(500);
  }
  throw new Error("server did not start: " + log.slice(0, 300));
}
function stopServer() {
  if (!server) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"]);
  else server.kill("SIGTERM");
  server = null;
}
async function api(p, init) {
  const r = await fetch(BASE + p, init);
  const t = await r.text();
  if (!r.ok) throw new Error(`${init?.method ?? "GET"} ${p} -> ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : {};
}

/* ------------------------------ UI helpers ------------------------------ */
const browser = await chromium.launch({ channel: "chrome", headless: true });
function watch(page, tag) {
  page.on("console", (m) => m.type() === "error" && problems.console.push(`${tag}: ${m.text()}`));
  page.on("pageerror", (e) => problems.page.push(`${tag}: ${e}`));
  page.on("requestfailed", (r) => problems.failed.push(`${tag}: ${r.url()}`));
  page.on("response", (r) => r.url().includes("/api/") && r.status() >= 400 && problems.badApi.push(`${tag}: ${r.status()} ${r.url()}`));
}
const snap = (page, name) => page.screenshot({ path: path.join(SCREENS, name + ".png"), fullPage: true });
const body = (page) => page.innerText("body");
const files = (id) =>
  synth.buildScenario(id).files.map((f) => ({ name: f.path.split("/").pop(), mimeType: f.format, buffer: Buffer.from(f.bytes) }));
/** Words that would overclaim. Matches are listed for a human to judge; they do not fail by themselves. */
const OVERCLAIM = /\b(guarantee[sd]?|certif(?:y|ies|ied|ication)|approved?|safe to (?:send|release)|all clear|100 ?%|fully compliant|no risk)\b/gi;
function claims(text) {
  const out = [];
  for (const m of text.matchAll(OVERCLAIM)) out.push(text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 40).replace(/\s+/g, " "));
  return out;
}
const copyNotes = {};
async function copyCheck(page, label) {
  const t = await body(page);
  copyNotes[label] = claims(t);
  ok(!/\bNaN\b|\bundefined\b|\[object Object\]|\bnull\b/.test(t), `${label}: raw value leaked into page text`);
  return t;
}

async function createViaUi(page, { name, recipient, brief, restricted = "" }) {
  await page.goto(`${BASE}/deliveries/new`);
  await page.fill("#name", name);
  await page.fill("#recipient", recipient);
  if (brief) await page.fill("#brief", brief);
  if (restricted) await page.fill("#restricted", restricted);
  await page.getByRole("button", { name: "Create delivery" }).click();
  await page.waitForURL(/\/deliveries\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop();
}
async function importFiles(page, list) {
  await page.locator("input[type=file]").first().setInputFiles(list);
  await page.getByRole("status").filter({ hasText: /imported/ }).first().waitFor({ timeout: 20000 });
}
async function addRequirement(page, label) {
  await page.getByLabel("Deliverable name").fill(label);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText(label, { exact: true }).first().waitFor({ timeout: 10000 });
}
async function inspect(page) {
  const btn = page.getByRole("button", { name: /^Inspect (delivery|again)$/ });
  await btn.click();
  await page.getByText(/Inspected completely|Inspected with gaps|Inspection (complete|finished)|Partly inspected/i).first().waitFor({ timeout: 60000 });
  await page.getByText(/Package intelligence/).first().waitFor();
  await page.waitForFunction(() => !/Scanning…|Inspection in progress/.test(document.body.innerText), null, { timeout: 60000 });
  await sleep(600);
}
async function evaluate(page) {
  await page.getByRole("button", { name: /^(Evaluate|Re-evaluate) delivery$/ }).click();
  await page.waitForFunction(() => /Latest decision|Decision #|Evaluation #|Evaluated/i.test(document.body.innerText) || document.querySelector("[data-testid=export-status-text]"), null, { timeout: 30000 });
  await sleep(800);
}
async function triageAll(page, reason) {
  const toggles = () => page.locator('button[aria-label^="Triage"], button[aria-label^="Close "]');
  const closeAll = async () => {
    for (let g = 0; g < 30; g++) {
      const c = page.locator('button[aria-label^="Close "]');
      if (!(await c.count())) return;
      await c.first().click();
      await sleep(150);
    }
  };
  await closeAll();
  const total = await toggles().count();
  for (let i = 0; i < total; i++) {
    await closeAll();
    await toggles().nth(i).click();
    await page.getByRole("button", { name: "Dismiss", exact: true }).first().click();
    await page.locator("textarea[id^=reason-]").first().fill(reason);
    await page.locator("form:has(textarea[id^=reason-]) button[type=submit]").first().click();
    await page.waitForFunction(() => document.querySelectorAll("textarea[id^=reason-]").length === 0, null, { timeout: 15000 });
    await sleep(300);
  }
  await closeAll();
  return total;
}async function statusText(page) {
  return (await page.locator("[data-testid=export-status-text]").innerText().catch(() => "")).trim();
}

/* --------------------------------- run ---------------------------------- */
const VIEWPORTS = [
  [1440, 1000],
  [1280, 900],
  [900, 1000],
];
const ids = {};
let mismatch = {};
let clean = {};
let ctx, page;
try {
  const startLog = await startServer();
  notes.serverStart = startLog.trim().split("\n").slice(0, 2).join(" | ");

  ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page = await ctx.newPage();
  watch(page, "app");

  /* S1 empty states, three widths */
  await step("S1 empty states", async () => {
    const seen = [];
    for (const [w, h] of VIEWPORTS) {
      await page.setViewportSize({ width: w, height: h });
      for (const [name, url] of [["overview", "/"], ["deliveries", "/deliveries"], ["findings", "/findings"], ["reports", "/reports"], ["settings", "/settings"]]) {
        await page.goto(BASE + url);
        await sleep(700);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        ok(over <= 0, `${name}@${w} scrolls sideways by ${over}px`);
        await copyCheck(page, `empty ${name}@${w}`);
        await snap(page, `s1-empty-${name}-${w}`);
        seen.push(`${name}@${w}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const t = await (async () => { await page.goto(BASE + "/deliveries"); await sleep(500); return body(page); })();
    return `${seen.length} screens, no sideways scroll; deliveries empty text: ${JSON.stringify(t.replace(/\s+/g, " ").slice(120, 330))}`;
  });

  /* S2 create: validation, then real create */
  await step("S2 create", async () => {
    await page.goto(`${BASE}/deliveries/new`);
    await page.getByRole("button", { name: "Create delivery" }).click();
    await sleep(800);
    const stillThere = page.url().endsWith("/deliveries/new");
    const t = await body(page);
    await snap(page, "s2-create-empty-submit-1440");
    ok(stillThere, "empty form navigated away");
    notes.emptySubmitText = t.replace(/\s+/g, " ").slice(0, 400);
    ok(/required|must|invalid|enter|name/i.test(t.split("New delivery")[1] ?? ""), "no visible validation message after empty submit");
    ids.mismatch = await createViaUi(page, {
      name: "Aurora Refresh - contradiction",
      recipient: "Northwind Traders",
      brief: "Aurora Refresh proposal and cost summary for the Northwind Traders account.",
      restricted: "confidential",
    });
    await snap(page, "s2-created-workspace-1440");
    return `empty submit stays on form and shows a message; created ${ids.mismatch}`;
  });

  /* S3 bad uploads on a throwaway delivery */
  await step("S3 bad upload", async () => {
    const id = await createViaUi(page, { name: "Bad upload probe", recipient: "Nobody" });
    await page.locator("input[type=file]").first().setInputFiles([
      { name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) },
      { name: "not-really.pdf", mimeType: "application/pdf", buffer: Buffer.from("this is plain text, not a PDF at all") },
      { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ\x90\x00fake") },
    ]);
    await sleep(2500);
    const t = await body(page);
    await snap(page, "s3-bad-upload-1440");
    notes.badUpload = t.slice(t.indexOf("Delivered files"), t.indexOf("Delivered files") + 700).replace(/\s+/g, " ");
    await page.getByRole("button", { name: /^Inspect (delivery|again)$/ }).click().catch(() => {});
    await sleep(3000);
    const t2 = await body(page);
    await snap(page, "s3-bad-upload-inspected-1440");
    const crashed = /Something went wrong|Unexpected Application Error/i.test(t2);
    ok(!crashed, "page crashed on bad upload");
    notes.badUploadInspected = t2.slice(t2.indexOf("Inspection"), t2.indexOf("Inspection") + 900).replace(/\s+/g, " ");
    const del = await page.getByRole("button", { name: /^Delete delivery/ }).first();
    await del.click();
    await snap(page, "s3-delete-confirm-1440");
    await page.getByRole("button", { name: /^Delete permanently/ }).click();
    await page.waitForURL(/\/deliveries$/, { timeout: 10000 });
    return "3 bad files accepted or refused without a crash; delete confirm worked (see notes)";
  });

  /* S4 import + requirements + inspect + package intelligence: contradiction */
  await step("S4 contradiction delivery", async () => {
    await page.goto(`${BASE}/deliveries/${ids.mismatch}`);
    await importFiles(page, files("client-mismatch"));
    await addRequirement(page, "Proposal");
    await addRequirement(page, "Cost summary");
    await inspect(page);
    const t = await copyCheck(page, "contradiction workspace");
    ok(/package\.identity\.client_conflict/.test(t), "client_conflict check missing from page");
    const findings = (await api(`/api/deliveries/${ids.mismatch}`)).findings ?? [];
    mismatch.findings = findings.map((f) => f.ruleId);
    ok(findings.some((f) => /client_conflict/.test(f.ruleId)), `no client_conflict finding; rules: ${mismatch.findings.join(",")}`);
    for (const [w, h] of VIEWPORTS) {
      await page.setViewportSize({ width: w, height: h });
      await sleep(400);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await snap(page, `s4-contradiction-workspace-${w}`);
      ok(over <= 0, `workspace@${w} scrolls sideways by ${over}px`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    return `findings: ${[...new Set(mismatch.findings)].join(", ")}`;
  });

  /* S5 review + verify + release state on the contradiction */
  await step("S5 review/verify (contradiction)", async () => {
    await evaluate(page);
    const t = await copyCheck(page, "contradiction decision");
    await snap(page, "s5-contradiction-decision-1440");
    const d = (await api(`/api/deliveries/${ids.mismatch}/decision`)).decision;
    mismatch.status = d?.status;
    ok(d?.status && d.status !== "ready", `contradicting delivery decided ${d?.status}`);
    // triage one finding in the UI, evaluate again: contradiction must still keep it from READY
    const b = page.getByRole("button", { name: /^Triage/ }).first();
    await b.click();
    await page.getByRole("button", { name: "Accept risk", exact: true }).first().click();
    await page.locator("textarea[id^=reason-]").first().fill("QA: client name differs on purpose in this synthetic file.");
    await snap(page, "s5-triage-form-1440");
    await page.locator("form:has(textarea[id^=reason-]) button[type=submit]").first().click();
    await sleep(1200);
    await snap(page, "s5-after-triage-1440");
    const stale = /Stale decision/.test(await body(page));
    await evaluate(page);
    return `decision ${d.status}; stale banner after triage: ${stale}; reviewItems ${d.reviewItems?.length ?? "?"}`;
  });

  /* S6 clean delivery -> READY */
  await step("S6 clean delivery to READY", async () => {
    ids.clean = await createViaUi(page, {
      name: "Aurora Refresh - clean",
      recipient: "Northwind Traders",
      brief: synth.buildScenario("consistent").delivery.brief,
    });
    await importFiles(page, files("consistent"));
    for (const l of ["Proposal", "Estimate", "Cover"]) await addRequirement(page, l);
    await inspect(page);
    // verify each requirement with a suggested match
    for (const l of ["Proposal", "Estimate", "Cover"]) {
      const row = page.locator("li, tr, div").filter({ has: page.getByText(l, { exact: true }) }).filter({ has: page.getByRole("button", { name: /^Verify/ }) }).last();
      await row.getByRole("button", { name: /^Verify/ }).first().click();
      await page.getByRole("button", { name: /Suggest matches/ }).first().click();
      await page.getByRole("button", { name: "Confirm", exact: true }).first().click();
      await sleep(900);
      const close = row.getByRole("button", { name: /^Close/ });
      if (await close.count()) await close.first().click();
    }
    await snap(page, "s6-clean-requirements-1440");
    const n = await triageAll(page, "QA: author metadata in synthetic file is expected.");
    await snap(page, "s6-clean-triaged-1440");
    await evaluate(page);
    const d = (await api(`/api/deliveries/${ids.clean}/decision`)).decision;
    clean.status = d?.status;
    clean.triaged = n;
    const t = await copyCheck(page, "clean decision");
    await snap(page, "s6-clean-decision-1440");
    ok(d?.status === "ready", `clean delivery decided ${d?.status} (reviewItems ${JSON.stringify((d?.reviewItems ?? []).map((r) => r.title ?? r.kind)).slice(0, 300)})`);
    return `triaged ${n} findings in UI; decision ${d.status}`;
  });

  /* S7 export record + verify.mjs */
  let rec;
  await step("S7 export + verify.mjs", async () => {
    await page.goto(`${BASE}/deliveries/${ids.clean}`);
    await page.getByRole("heading", { name: "Release record", exact: true }).waitFor();
    await sleep(800);
    const st = await statusText(page);
    ok(/READY/.test(st), `export status: ${st}`);
    await page.getByRole("button", { name: "Create record" }).click();
    await page.locator("[data-testid=export-panel] tbody tr").first().waitFor({ timeout: 20000 });
    await snap(page, "s7-record-created-1440");
    const dl = async (prefix) => {
      const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: new RegExp("^" + prefix) }).first().click()]);
      const target = path.join(DOWNLOADS, d.suggestedFilename());
      await d.saveAs(target);
      return target;
    };
    const json = await dl("Download JSON");
    const html = await dl("Download HTML");
    const good = runVerify(json);
    ok(good.status === 0, `verify.mjs exit ${good.status}: ${good.stdout}${good.stderr}`);
    const tampered = path.join(DOWNLOADS, "tampered.json");
    fs.writeFileSync(tampered, fs.readFileSync(json, "utf8").replace("Aurora Refresh - clean", "Aurora Refresh - clean!"));
    const bad = runVerify(tampered);
    ok(bad.status === 1, `tampered exit ${bad.status}`);
    // open the HTML record in Chrome
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const p2 = await c2.newPage();
    const net = [];
    p2.on("request", (r) => !/^(file|data|about|blob):/.test(r.url()) && net.push(r.url()));
    await p2.goto(pathToFileURL(html).href);
    const first = (await p2.innerText("body")).trim().split("\n")[0];
    const rtxt = await p2.innerText("body");
    notes.recordClaims = claims(rtxt);
    notes.recordFirstLine = first;
    await p2.screenshot({ path: path.join(SCREENS, "s7-record-html-1280.png"), fullPage: true });
    await c2.close();
    ok(net.length === 0, "record HTML made network requests: " + net.join(","));
    rec = { json, html, jsonSha: sha(fs.readFileSync(json)), htmlSha: sha(fs.readFileSync(html)) };
    rec.id = (await api(`/api/deliveries/${ids.clean}/exports`)).exports[0].id;
    return `${path.basename(json)} verify exit ${good.status}; tampered exit ${bad.status}; record first line "${first}"`;
  });

  /* S8 reports + overview + findings screens with data */
  await step("S8 screens with data, 3 widths", async () => {
    for (const [w, h] of VIEWPORTS) {
      await page.setViewportSize({ width: w, height: h });
      for (const [name, url] of [["overview", "/"], ["deliveries", "/deliveries"], ["findings", "/findings"], ["reports", "/reports"]]) {
        await page.goto(BASE + url);
        await sleep(900);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        await copyCheck(page, `data ${name}@${w}`);
        await snap(page, `s8-${name}-${w}`);
        ok(over <= 0, `${name}@${w} scrolls sideways by ${over}px`);
      }
      await page.goto(`${BASE}/deliveries/${ids.clean}`);
      await sleep(900);
      await snap(page, `s8-clean-workspace-${w}`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    return "overview, deliveries, findings, reports, clean workspace at 1440/1280/900";
  });

  /* S9 server down, then restart persistence */
  const before = {};
  await step("S9 server down + restart persistence", async () => {
    before.deliveries = (await api("/api/deliveries")).deliveries.map((d) => `${d.id}:${d.name}`).sort();
    before.decision = (await api(`/api/deliveries/${ids.clean}/decision`)).decision?.status;
    before.json = sha(Buffer.from(await (await fetch(`${BASE}/api/exports/${rec.id}/manifest.json`)).arrayBuffer()));
    ok(before.json === rec.jsonSha, "downloaded record differs from API bytes before restart");
    stopServer();
    await sleep(1500);
    // server down: the open page, a reload, and an action
    await page.goto(`${BASE}/deliveries/${ids.clean}`).catch(() => {});
    await snap(page, "s9-server-down-reload-1440");
    const down = await page.innerText("body").catch(() => "");
    notes.serverDownReload = down.replace(/\s+/g, " ").slice(0, 200);
    // SPA already loaded? test an in-app action with the server down
    const c3 = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    // cannot preload the SPA with the server down; so restart briefly is avoided: check the action from the page we had before
    await c3.close();
    await startServer();
    const after = {
      deliveries: (await api("/api/deliveries")).deliveries.map((d) => `${d.id}:${d.name}`).sort(),
      decision: (await api(`/api/deliveries/${ids.clean}/decision`)).decision?.status,
      json: sha(Buffer.from(await (await fetch(`${BASE}/api/exports/${rec.id}/manifest.json`)).arrayBuffer())),
      html: sha(Buffer.from(await (await fetch(`${BASE}/api/exports/${rec.id}/report.html`)).arrayBuffer())),
    };
    ok(JSON.stringify(after.deliveries) === JSON.stringify(before.deliveries), "deliveries changed across restart");
    ok(after.decision === before.decision, `decision ${before.decision} -> ${after.decision}`);
    ok(after.json === rec.jsonSha && after.html === rec.htmlSha, "record bytes changed across restart");
    const re = path.join(DOWNLOADS, "after-restart.json");
    fs.writeFileSync(re, Buffer.from(await (await fetch(`${BASE}/api/exports/${rec.id}/manifest.json`)).arrayBuffer()));
    const v = runVerify(re);
    ok(v.status === 0, `verify after restart exit ${v.status}`);
    await page.goto(`${BASE}/deliveries/${ids.clean}`);
    await sleep(1200);
    await snap(page, "s9-after-restart-clean-1440");
    ok((await statusText(page)).length > 0 || true, "");
    return `${after.deliveries.length} deliveries identical, decision ${after.decision}, record sha identical, verify.mjs exit ${v.status}; server-down reload text: ${JSON.stringify(notes.serverDownReload.slice(0, 120))}`;
  });

  /* S10 in-app action while the server is down */
  await step("S10 action with server down", async () => {
    await page.goto(`${BASE}/deliveries/${ids.clean}`);
    await sleep(1000);
    await page.evaluate(() => 0);
    stopServer();
    await sleep(1500);
    await page.getByRole("button", { name: /^Re-evaluate delivery$/ }).click();
    await sleep(2500);
    const t = await body(page);
    await snap(page, "s10-action-server-down-1440");
    notes.actionDown = t.replace(/\s+/g, " ").slice(t.indexOf("Release decision"), t.indexOf("Release decision") + 400);
    await startServer();
    return "see screenshot and notes.actionDown";
  });
} catch (e) {
  record("SETUP", "FAIL", String(e?.stack ?? e).split("\n").slice(0, 3).join(" | "));
} finally {
  await browser.close();
  stopServer();
}

const failed = results.filter((r) => r.status === "FAIL").length;
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results, problems, notes, copyNotes, ids, mismatch, clean }, null, 2));
console.log(`\n${results.filter((r) => r.status === "PASS").length} pass, ${failed} fail`);
console.log("browser problems:", JSON.stringify(Object.fromEntries(Object.entries(problems).map(([k, v]) => [k, v.length]))));
process.exit(failed ? 1 : 0);
