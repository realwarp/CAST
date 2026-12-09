#!/usr/bin/env node
/**
 * Step 2 of the demo data: one reviewer decision on the client-name conflict, a re-evaluation,
 * one masked inspection record, then packages/release-record/verify.mjs on the downloaded JSON.
 * Real outputs are saved under demo/flute-host/scratch/ and demo/flute-host/public/ (both untracked).
 *
 *   CAST_API=http://127.0.0.1:4390 node demo/record.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOST = path.join(HERE, "flute-host");
const API = process.env.CAST_API ?? "http://127.0.0.1:4390";
const seed = JSON.parse(fs.readFileSync(path.join(HOST, "scratch", "seed.json"), "utf8"));

async function j(p, init) {
  const r = await fetch(API + p, init);
  const t = await r.text();
  if (!r.ok) throw new Error(`${init?.method ?? "GET"} ${p} -> ${r.status} ${t.slice(0, 300)}`);
  return { text: t, json: t && t.startsWith("{") ? JSON.parse(t) : null };
}
const send = (method, p, body) =>
  j(p, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

const id = seed.main.id;
const dec0 = (await j(`/api/deliveries/${id}/decision`)).json.decision;
const conflict = dec0.reviewItems.find((r) => r.message.includes("package.identity.client_conflict"));
const fid = conflict.refs.findingIds[0];

await send("PATCH", `/api/findings/${fid}/decision`, {
  deliveryId: id,
  kind: "resolved",
  reason: "Cost summary names Contoso Ltd. Sender will reissue it for Northwind Traders.",
});
let dec = null;
for (let i = 0; i < 50; i++) {
  try {
    dec = (await send("POST", `/api/deliveries/${id}/evaluate`)).json.decision;
    break;
  } catch (e) {
    if (!String(e.message).includes("409")) throw e;
    await new Promise((r) => setTimeout(r, 300));
  }
}
const exp = (await send("POST", `/api/deliveries/${id}/exports`, { evidenceDetail: "masked", actor: "demo reviewer" })).json.export;

fs.mkdirSync(path.join(HOST, "public"), { recursive: true });
const manifest = (await j(`/api/exports/${exp.id}/manifest.json`)).text;
const html = (await j(`/api/exports/${exp.id}/report.html`)).text;
const manifestPath = path.join(HOST, "scratch", "record.json");
fs.writeFileSync(manifestPath, manifest);
fs.writeFileSync(path.join(HOST, "public", "record.html"), html);

const v = spawnSync(process.execPath, [path.join(HERE, "..", "packages", "release-record", "verify.mjs"), manifestPath], { encoding: "utf8" });
const verify = { cmd: "node packages/release-record/verify.mjs record.json", exit: v.status, stdout: v.stdout, stderr: v.stderr };
fs.writeFileSync(path.join(HOST, "scratch", "verify.json"), JSON.stringify(verify, null, 2));
fs.writeFileSync(
  path.join(HOST, "scratch", "record-meta.json"),
  JSON.stringify({ decisionedFinding: fid, statusAfter: dec.status, reviewItemsAfter: dec.reviewItems.length, export: exp }, null, 2),
);
console.log(JSON.stringify({ statusAfter: dec.status, openItems: dec.reviewItems.length, export: exp.id, flags: exp.flags, verifyExit: v.status }, null, 2));
console.log(v.stdout, v.stderr);
