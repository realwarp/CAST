import { Surface } from "@webprodigies/flute";

/** The inspection record exactly as CAST exported it (public/record.html, copied by demo/record.mjs), shown in an iframe. */
export default function RecordHtml() {
  return (
    <Surface id="page" style={{ width: 1100, height: 800, overflow: "hidden", background: "#fff" }}>
      <iframe title="CAST inspection record" src="/record.html" style={{ width: 1100, height: 800, border: 0, background: "#fff" }} />
    </Surface>
  );
}
