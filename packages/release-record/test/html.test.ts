import { describe, expect, test } from "bun:test";
import { buildManifest, escapeHtml, neutralizeForDisplay, renderReportHtml } from "../src/index.js";
import { blockedInput, failedRunInput, finding, needsReviewInput, readyInput, triage } from "./fixtures.js";

const PAYLOADS = [
  "<script>alert(1)</script>",
  '"><img src=x onerror=alert(1)>',
  "</style><script>alert(2)</script>",
  "javascript:alert(3)",
  "&amp;",
  "`tick`",
  "rtl\u202Eevil",
  "nul\u0000byte",
  "x".repeat(5000),
];

const ALLOWED_TAGS = new Set([
  "html", "head", "meta", "title", "style", "body", "main", "header", "footer", "section",
  "h1", "h2", "h3", "p", "ul", "li", "table", "caption", "thead", "tbody", "tr", "th", "td",
  "strong", "br", "pre", "span",
]);

function tags(html: string): string[] {
  return [...html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)/g)].map((m) => (m[1] ?? "").toLowerCase());
}

describe("HTML structure", () => {
  const manifests = {
    ready: buildManifest(readyInput()).manifest,
    needs: buildManifest(needsReviewInput()).manifest,
    blocked: buildManifest(blockedInput()).manifest,
    failed: buildManifest(failedRunInput()).manifest,
    masked: buildManifest(needsReviewInput({ evidenceDetail: "masked" })).manifest,
  };

  for (const [name, m] of Object.entries(manifests)) {
    test(`${name}: banner is the first visible text, CSP present, only allowed elements`, () => {
      const html = renderReportHtml(m);
      const body = html.slice(html.indexOf("<body>"));
      const firstText = body.replace(/<[^>]*>/g, "\u0000").split("\u0000").find((s) => s.trim() !== "");
      expect(firstText?.trim()).toBe(escapeHtml(m.banner.title));
      expect(html).toContain('<meta http-equiv="Content-Security-Policy"');
      expect(html).toContain("default-src 'none'");
      expect(html).toContain("@media print");
      expect(html).toContain("print-footer");
      for (const forbidden of ["<script", "<link", "<iframe", "<img", "<object", "<form", "<embed", "<a ", "@import", "url("]) {
        expect(html.toLowerCase()).not.toContain(forbidden);
      }
      expect(tags(html).filter((t) => !ALLOWED_TAGS.has(t))).toEqual([]);
      for (const tag of html.match(/<[^>]*>/g) ?? []) expect(tag).not.toMatch(/\son\w+\s*=/i);
      expect(html).not.toMatch(/https?:\/\//);
    });
  }

  test("derived-from-manifest statement is present and the HTML is never called verified", () => {
    const html = renderReportHtml(manifests.ready);
    expect(html).toContain("derived from the JSON manifest");
    expect(html).toContain("source of truth");
    expect(html.toLowerCase()).not.toMatch(/verified (report|html)|html is verified/);
    expect(html).toContain(manifests.ready.integrity.digest);
  });

  test("required sections and no certification wording", () => {
    const html = renderReportHtml(manifests.needs);
    for (const h of [
      "About this record", "Release state", "What was checked", "What could not be checked",
      "What was found", "Decisions recorded by people", "File inventory", "How to verify this record",
    ]) expect(html).toContain(`<h2>${h}</h2>`);
    expect(html).toContain("NOT A RELEASE APPROVAL");
    expect(html.toLowerCase()).not.toMatch(/certified|guarantee[sd]? |compliant/);
    expect(html).toContain("logo.png");
  });

  test("masked HTML says details are withheld", () => {
    expect(renderReportHtml(manifests.masked)).toContain("Details withheld at export.");
    expect(renderReportHtml(manifests.masked)).toContain("Evidence detail: masked");
  });

  test("no unverified areas: honest empty text", () => {
    expect(renderReportHtml(manifests.ready)).toContain("CAST recorded no unverified areas.");
  });

  test("absent package analysis is stated, not implied clean", () => {
    expect(renderReportHtml(manifests.failed)).toContain("No package analysis was recorded for this run.");
  });
});

describe("XSS fixtures", () => {
  for (const [i, payload] of PAYLOADS.entries()) {
    test(`payload ${i} is escaped everywhere it can appear`, () => {
      const base = readyInput();
      const input = readyInput({
        delivery: { ...base.delivery, name: payload, recipient: payload },
        files: [{ ...base.files[0]!, name: payload, path: payload }, base.files[1]!],
        findings: [
          finding("1", {
            title: payload,
            explanation: payload,
            recommendedAction: payload,
            fileName: payload,
            evidence: [{ fileId: "f1", locator: payload, excerpt: payload, source: payload }],
          }),
        ],
        requirements: [
          { ...base.requirements[0]!, label: payload },
          { ...base.requirements[1]!, waiverReason: payload },
        ],
        triage: [triage("t1", "1", { reason: payload })],
        createdBy: payload,
      });
      const { manifest } = buildManifest(input);
      const html = renderReportHtml(manifest);
      expect(tags(html).filter((t) => !ALLOWED_TAGS.has(t))).toEqual([]);
      expect(html.toLowerCase()).not.toContain("<script");
      expect(html).not.toContain("<img");
      for (const tag of html.match(/<[^>]*>/g) ?? []) expect(tag).not.toMatch(/\son\w+\s*=/i);
      expect(html).toContain(escapeHtml(payload));
      expect(html).not.toContain("\u202E");
      expect(html).not.toContain("\u0000");
    });
  }

  test("escapeHtml and neutralizeForDisplay", () => {
    expect(escapeHtml(`<>&"'\``)).toBe("&lt;&gt;&amp;&quot;&#39;&#96;");
    expect(neutralizeForDisplay("a\u202Eb")).toBe("a\u2039U+202E\u203Ab");
    expect(neutralizeForDisplay("tab\tnl\n")).toBe("tab\tnl\n");
    expect(neutralizeForDisplay("\u0085\u2067")).toContain("U+0085");
  });
});
