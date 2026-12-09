#!/usr/bin/env node
/**
 * Seeds the scratch CAST server with the demo dataset (synthetic documents from @cast/synth)
 * and records one reviewer decision plus one inspection record, through the same HTTP API the UI uses.
 *
 *   CAST_API=http://127.0.0.1:4390 node demo/seed.mjs
 *
 * It only ever talks to CAST_API. Point it at a scratch server, never real data.
 * Writes demo/flute-host/scratch/seed.json (ids, names, statuses) for later steps.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const API = process.env.CAST_API ?? "http://127.0.0.1:4390";
const synth = await import(pathToFileURL(path.join(REPO, "packages/synth/dist/index.js")).href);

async function j(p, init) {
  const r = await fetch(API + p, init);
  const t = await r.text();
  if (!r.ok) throw new Error(`${init?.method ?? "GET"} ${p} -> ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
}
const send = (method, p, body) =>
  j(p, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

async function settle(id) {
  for (let i = 0; i < 120; i++) {
    try {
      return await send("POST", `/api/deliveries/${id}/evaluate`);
    } catch (e) {
      if (!String(e.message).includes("409")) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error("scan never settled");
}

async function seed(scenario, name, recipient) {
  const s = synth.buildScenario(scenario);
  const { delivery } = await send("POST", "/api/deliveries", {
    name: name ?? s.delivery.name,
    recipient: recipient ?? s.delivery.recipient,
    brief: s.delivery.brief ?? "",
    restrictedTerms: [],
  });
  const form = new FormData();
  for (const f of s.files) form.append("files", new Blob([f.bytes], { type: f.format }), f.path.split("/").pop());
  const r = await fetch(`${API}/api/deliveries/${delivery.id}/files`, { method: "POST", body: form });
  if (!r.ok) throw new Error(`upload ${r.status}`);
  if (s.requirements.length) await send("POST", `/api/deliveries/${delivery.id}/requirements`, s.requirements);
  await send("POST", `/api/deliveries/${delivery.id}/scans`);
  await settle(delivery.id);
  return delivery;
}

const out = {};
const clean = await seed("consistent", "Harbor Brand Kit", "Harbor & Co");
const main = await seed("client-mismatch");
out.clean = clean;
out.main = main;

out.statusBefore = (await j(`/api/deliveries/${main.id}/decision`)).decision.status;
console.log(JSON.stringify(out, null, 2));
fs.mkdirSync(path.join(HERE, "flute-host", "scratch"), { recursive: true });
fs.writeFileSync(path.join(HERE, "flute-host", "scratch", "seed.json"), JSON.stringify(out, null, 2));
