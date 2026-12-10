/**
 * Pre-run survey (no package analysis): extract text with the shipped
 * extractor and list labelled-field candidates, so EXPECTED.md can be written
 * from what the documents actually contain before any check is run.
 *
 *   bun docs/eval/survey.ts <corpusDir> > survey.txt
 */
import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { extractText } from "../../packages/inspectors/src/index.ts";

const dir = process.argv[2]!;
const LABEL =
  /^\s*(prepared for|addressed to|for the attention of|client name|bill to|sold to|customer|client|account|attn|project name|project title|project|engagement|campaign|delivery date|submission date|deadline date|deadline|due date|date due|due|e-?mail address|email address|e-?mail|contact email|telephone number|phone number|contact number|mobile number|telephone|phone|mobile|tel|cell|grand total|total amount|total due|amount due|invoice total|total)\b\s*[:\-–—]?\s*(.*)$/i;

for (const name of readdirSync(dir).sort()) {
  const bytes = new Uint8Array(readFileSync(join(dir, name)));
  const r = await extractText(bytes, { extension: extname(name) }, { maxTextChars: 200000 });
  const chars = r.segments.reduce((n, s) => n + s.text.length, 0);
  console.log(`\n=== ${name} extractable=${r.extractable} chars=${chars} segs=${r.segments.length}`);
  console.log(`  meta=${JSON.stringify(r.metadata)}`);
  for (const l of r.limitations) console.log(`  LIMIT: ${l}`);
  let hits = 0;
  for (const s of r.segments) {
    for (const line of s.text.split(/\r?\n/)) {
      const m = LABEL.exec(line);
      if (m && m[2] && m[2].trim().length > 0 && hits < 25) {
        hits++;
        console.log(`  [${s.locator}] ${line.trim().slice(0, 140)}`);
      }
    }
  }
}
