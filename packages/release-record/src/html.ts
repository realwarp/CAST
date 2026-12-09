import type { ReleaseRecordManifest } from "@cast/shared";
import { FLAG_TEXT } from "./banner.js";

const SEVERITY_ORDER = ["critical", "high", "medium", "low", "informational"] as const;

/** Replace characters that can hide or reorder text with a visible token. */
export function neutralizeForDisplay(value: string): string {
  return value.replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g,
    (ch) => `\u2039U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}\u203A`,
  );
}

/** The only path from data into the HTML. */
export function escapeHtml(value: string): string {
  return neutralizeForDisplay(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

const e = escapeHtml;
const WITHHELD = "Details withheld at export.";
const NOT_RECORDED = "none recorded";

const STATUS_WORD: Record<string, string> = {
  ready: "READY",
  needs_review: "NEEDS REVIEW",
  blocked: "BLOCKED",
};
const BANNER_CLASS: Record<string, string> = {
  INSPECTION_READY: "banner-ready",
  INSPECTION_NEEDS_REVIEW: "banner-review",
  INSPECTION_BLOCKED: "banner-blocked",
};

const CSS = `
body{font-family:Georgia,"Times New Roman",serif;color:#111;background:#fff;margin:0 auto;padding:1.5rem;max-width:62rem;line-height:1.45;font-size:15px}
h1{font-size:1.5rem;margin:0 0 .5rem}h2{font-size:1.2rem;margin:2rem 0 .5rem;border-bottom:1px solid #111;padding-bottom:.2rem}h3{font-size:1rem;margin:1rem 0 .3rem}
.banner{border:3px solid #111;padding:1rem;margin-bottom:1.5rem}
.banner-ready{border-color:#14532d}.banner-review{border-color:#7c2d12}.banner-blocked{border-color:#7f1d1d}
.chips{list-style:none;padding:0;margin:.5rem 0;display:flex;flex-wrap:wrap;gap:.4rem}
.chips li{border:1px solid #111;padding:.1rem .5rem;font-size:.85rem}
table{border-collapse:collapse;width:100%;margin:.5rem 0 1rem;font-size:.85rem}
caption{text-align:left;font-weight:bold;padding:.2rem 0}
th,td{border:1px solid #444;padding:.25rem .4rem;text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:#eee}
.mono{font-family:Consolas,"Courier New",monospace;overflow-wrap:anywhere;word-break:break-all}
pre{border:1px solid #444;padding:.5rem;white-space:pre-wrap;overflow-wrap:anywhere}
.note{font-size:.9rem}
.print-footer{display:none}
@media print{body{max-width:none;padding:0;font-size:11pt}tr{page-break-inside:avoid}thead{display:table-header-group}.print-footer{display:block;position:fixed;bottom:0;left:0;right:0;font-size:8pt;border-top:1px solid #111;background:#fff;padding:.2rem 0}main{padding-bottom:2rem}}
`;

type Cell = string;

function table(caption: string, head: string[], rows: Cell[][]): string {
  const th = head.map((h) => `<th scope="col">${e(h)}</th>`).join("");
  const body = rows
    .map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("");
  return `<table><caption>${e(caption)}</caption><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

/** Text that may be withheld (null) in masked records. */
function maybe(value: string | null | undefined): string {
  return value === null || value === undefined ? e(WITHHELD) : e(value);
}
function opt(value: string | null | undefined): string {
  return value === null || value === undefined || value === "" ? "-" : e(value);
}
function mono(value: string): string {
  return `<span class="mono">${e(value)}</span>`;
}
function list(items: string[]): string {
  return items.length === 0 ? "-" : items.map(e).join(", ");
}

export function renderReportHtml(m: ReleaseRecordManifest): string {
  const full = m.options.evidenceDetail === "full";
  const statusWord = STATUS_WORD[m.decision.status] ?? m.decision.status;
  const title = `${m.banner.title} - ${m.delivery.name} - Record ${m.sequence}`;
  const shortDigest = m.integrity.digest.slice(0, 12);
  const out: string[] = [];

  // 0. Banner: first visible text.
  out.push(
    `<header class="banner ${BANNER_CLASS[m.banner.code] ?? ""}">` +
      `<h1>${e(m.banner.title)}</h1><p>${e(m.banner.text)}</p>` +
      (m.banner.flags.length
        ? `<ul class="chips">${m.banner.flags.map((f) => `<li>${e(FLAG_TEXT[f])}</li>`).join("")}</ul>`
        : "") +
      `<p class="note">This is a snapshot. Changes to the delivery after ${e(m.createdAt)} are not reflected.</p>` +
      `<p class="note">Evidence detail: ${full ? "full - contains document excerpts" : "masked"}</p></header>`,
  );

  // 1. About
  out.push(
    `<section><h2>About this record</h2>` +
      table("Record details", ["Item", "Value"], [
        ["Delivery", e(m.delivery.name)],
        ["Recipient", e(m.delivery.recipient)],
        ["Record number", String(m.sequence)],
        ["Record id", mono(m.recordId)],
        ["Created", `${e(m.createdAt)} by ${e(m.options.createdBy)}`],
        ["Generator", `${e(m.generator.name)} ${e(m.generator.version)}`],
        ["Release policy", e(m.provenance.policyVersion)],
        ["Inspection run", `#${m.provenance.runNumber} ${mono(m.provenance.runId)}`],
        ["Decision", mono(m.provenance.decisionId)],
        ["Manifest digest (sha256, canonical JSON)", mono(m.integrity.digest)],
      ]) +
      `<p class="note">This HTML is derived from the JSON manifest. The manifest digest above is the source of truth. This HTML is not covered by that digest, and CAST records its own SHA-256 separately.</p></section>`,
  );

  // 2. Statement
  out.push(
    `<section><h2>What this record is, and is not</h2><p>${e(m.statement)}</p><p class="note">${e(m.integrity.statement)}</p></section>`,
  );

  // 3. Release state
  const reasonRows = (items: ReleaseRecordManifest["decision"]["reasons"]) =>
    items.map((r) => [mono(r.code), maybe(r.message)]);
  const reasonTable = (caption: string, items: ReleaseRecordManifest["decision"]["reasons"]) =>
    items.length === 0
      ? `<p>${e(caption)}: ${NOT_RECORDED}.</p>`
      : table(caption, ["Code", "Message"], reasonRows(items));
  out.push(
    `<section><h2>Release state</h2><p>Decision status: <strong>${e(statusWord)}</strong> under policy ${e(m.decision.policyVersion)}, evaluated ${e(m.decision.evaluatedAt)}.</p>` +
      reasonTable("Blocking conditions", m.decision.blockingConditions) +
      reasonTable("Review items", m.decision.reviewItems) +
      (m.decision.exceptions.length === 0
        ? `<p>Accepted risks: ${NOT_RECORDED}.</p>`
        : table(
            "Accepted risks (recorded by a person)",
            ["Rule", "Hard block", "Policy permits", "Reason", "Actor", "Decided"],
            m.decision.exceptions.map((x) => [
              mono(x.ruleId),
              x.hardBlock ? "yes" : "no",
              x.policyPermits ? "yes" : "no",
              e(x.reason),
              e(x.actor),
              e(x.decidedAt),
            ]),
          )) +
      `</section>`,
  );

  // 4. What was checked
  const c = m.coverage;
  const counts = (r: Record<string, number> | null) =>
    r === null ? "no package analysis" : Object.keys(r).sort().map((k) => `${k}: ${r[k]}`).join(", ") || "-";
  out.push(
    `<section><h2>What was checked</h2>` +
      table("Inspection run", ["Item", "Value"], [
        ["Run", `#${m.run.number} (${e(m.run.status)})`],
        ["Run complete", c.runComplete ? "yes" : "no"],
        ["Files in delivery", String(c.filesTotal)],
        ["Files fully verified", String(c.filesVerified)],
        ["Files partly verified", String(c.filesPartial)],
        ["Files unsupported", String(c.filesUnsupported)],
        ["Files failed", String(c.filesFailed)],
        ["Files with unverified security-relevant content", String(c.unverifiedSecurityFiles)],
        ["File check results", e(counts(c.fileCheckStatusCounts))],
        ["Package check results", e(counts(c.packageCheckStatusCounts))],
      ]) +
      table(
        "Per-file inspection",
        ["File", "Inspector", "Status", "Checks verified"],
        m.files.map((f) => {
          const checks = f.scan?.checks ?? [];
          const verified = checks.filter((k) => k.status === "PASSED" || k.status === "FINDINGS").length;
          return [
            e(f.path),
            opt(f.scan?.inspectorId),
            f.scan ? e(f.scan.status) : "not scanned",
            f.scan ? `${verified} of ${checks.length}` : "-",
          ];
        }),
      ) +
      (m.packageAnalysis
        ? table(
            "Package analysis checks",
            ["Check", "Label", "Group", "Status"],
            m.packageAnalysis.checks.map((k) => [mono(k.checkId), e(k.label), e(k.group), e(k.status)]),
          )
        : `<p>No package analysis was recorded for this run. That is not a statement that the package is consistent.</p>`) +
      `</section>`,
  );

  // 5. What could not be checked
  const gaps: string[][] = [];
  for (const a of m.decision.unverifiedAreas) {
    gaps.push([
      opt(a.fileName),
      opt(a.capability),
      opt(a.status),
      a.message === null ? e(WITHHELD) : e(a.message),
    ]);
  }
  for (const f of m.files) {
    for (const k of f.scan?.checks ?? []) {
      if (k.status === "UNSUPPORTED" || k.status === "SKIPPED" || k.status === "FAILED") {
        gaps.push([e(f.path), e(k.capability), e(k.status), maybe(k.detail)]);
      }
    }
  }
  for (const k of m.packageAnalysis?.checks ?? []) {
    if (k.status === "UNSUPPORTED" || k.status === "SKIPPED" || k.status === "FAILED") {
      gaps.push(["(package)", e(k.checkId), e(k.status), maybe(k.detail)]);
    }
  }
  const limitationLines: string[] = [];
  const addLimits = (label: string, items: string[] | null, n: number) => {
    if (n === 0) return;
    if (items === null) limitationLines.push(`<li>${e(label)}: ${n} limitation(s). ${e(WITHHELD)}</li>`);
    else for (const t of items) limitationLines.push(`<li>${e(label)}: ${e(t)}</li>`);
  };
  addLimits("Run", m.run.limitations, m.run.limitationCount);
  if (m.packageAnalysis) addLimits("Package", m.packageAnalysis.limitations, m.packageAnalysis.limitationCount);
  for (const f of m.files) if (f.scan) addLimits(f.path, f.scan.limitations, f.scan.limitationCount);
  if (m.run.error !== null || m.run.status === "FAILED") {
    limitationLines.push(`<li>Run error: ${maybe(m.run.error)}</li>`);
  }
  out.push(
    `<section><h2>What could not be checked</h2>` +
      (gaps.length === 0 && limitationLines.length === 0
        ? `<p>CAST recorded no unverified areas. That is not a claim that everything was inspected.</p>`
        : (gaps.length ? table("Checks that did not complete", ["File", "Capability", "Status", "Detail"], gaps) : "") +
          (limitationLines.length ? `<h3>Limitations</h3><ul>${limitationLines.join("")}</ul>` : "")) +
      `</section>`,
  );

  // 6. What was found
  let found = `<section><h2>What was found</h2><p class="note">Observed by CAST.</p>`;
  if (m.findings.length === 0) found += `<p>No findings were recorded for this run. That is not a claim that nothing is wrong.</p>`;
  for (const sev of SEVERITY_ORDER) {
    const rows = m.findings.filter((f) => f.severity === sev);
    if (rows.length === 0) continue;
    found += table(
      `Severity: ${sev} (${rows.length})`,
      ["Rule", "File", "Where", "Description", "CAST kind"],
      rows.map((f) => {
        const where = f.evidence.map((x) => x.locator).filter((x): x is string => x !== null);
        const desc = full
          ? `<strong>${maybe(f.title)}</strong><br>${maybe(f.explanation)}` +
            f.evidence
              .filter((x) => x.excerpt)
              .map((x) => `<br>Excerpt: ${e(x.excerpt ?? "")}`)
              .join("") +
            `<br>Action: ${maybe(f.recommendedAction)}`
          : e(WITHHELD);
        return [mono(f.ruleId), opt(f.fileName), where.length ? list(where) : "-", desc, e(f.kind)];
      }),
    );
  }
  out.push(found + `</section>`);

  // 7. People
  out.push(
    `<section><h2>Decisions recorded by people</h2><p class="note">Recorded by a person. Not evidence from CAST.</p>` +
      (m.operator.requirements.length === 0
        ? `<p>Requirements: ${NOT_RECORDED}.</p>`
        : table(
            "Requirements",
            ["Requirement", "Required", "Status", "Method", "Matched files", "Waiver reason", "Actor", "Waived at"],
            m.operator.requirements.map((r) => [
              e(r.label),
              r.required ? "yes" : "no",
              e(r.status),
              e(r.method),
              String(r.matchedFileIds.length),
              opt(r.waiverReason),
              opt(r.waiverActor),
              opt(r.waivedAt),
            ]),
          )) +
      (m.operator.triage.length === 0
        ? `<p>Finding decisions: ${NOT_RECORDED}.</p>`
        : table(
            "Finding decisions",
            ["Finding", "Rule", "Decision", "Reason", "Actor", "Decided"],
            m.operator.triage.map((t) => [
              mono(t.findingId),
              mono(t.ruleId),
              e(t.kind),
              e(t.reason),
              e(t.actor),
              e(t.decidedAt),
            ]),
          )) +
      `</section>`,
  );

  // 8. Inventory
  out.push(
    `<section><h2>File inventory</h2>` +
      table(
        "Files in the delivery",
        ["Name", "Path", "Size (bytes)", "Format", "SHA-256"],
        m.files.map((f) => [e(f.name), e(f.path), String(f.size), opt(f.format), mono(f.sha256)]),
      ) +
      `</section>`,
  );

  // 9. Verify
  out.push(
    `<section><h2>How to verify this record</h2>` +
      `<p>The script verify.mjs ships with CAST in packages/release-record/verify.mjs. It needs Node 18 or later and nothing else. Check the manifest digest:</p>` +
      `<pre>node verify.mjs cast-inspection-record.json</pre>` +
      `<p>Check delivered files against the inventory above:</p>` +
      `<pre>node verify.mjs cast-inspection-record.json --files ./delivered-folder</pre>` +
      `<p>Without Node, hash one file and compare with the inventory by eye:</p>` +
      `<pre>Get-FileHash -Algorithm SHA256 &lt;file&gt;\nsha256sum &lt;file&gt;</pre>` +
      `<p class="note">A match proves only that the bytes equal what the manifest lists. The digest covers canonical JSON, not the file's own SHA-256, and anyone who edits the manifest can recompute it.</p></section>`,
  );

  const footer = `Record ${m.sequence} \u00B7 ${m.banner.title} \u00B7 digest ${shortDigest} \u00B7 snapshot, not a certification`;
  return (
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">\n` +
    `<meta name="referrer" content="no-referrer">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>${e(title)}</title>\n<style>${CSS}</style>\n</head>\n<body>\n<main>\n` +
    out.join("\n") +
    `\n</main>\n<footer class="print-footer">${e(footer)}</footer>\n</body>\n</html>\n`
  );
}
