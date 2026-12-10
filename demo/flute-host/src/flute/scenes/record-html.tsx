import { Surface } from "@webprodigies/flute";

/** The inspection record exactly as CAST exported it (public/record.html, copied by demo/record.mjs), shown in an iframe. */
export default function RecordHtml() {
  return (
    <Surface id="page" style={{ width: 1760, height: 800, overflow: "hidden", maskImage: "linear-gradient(to bottom, #000 88%, transparent)", background: "#fff" }}>
      <iframe title="CAST inspection record" src="/record.html" style={{ width: 1100, height: 500, zoom: 1.6, border: 0, background: "#fff" }} />
    </Surface>
  );
}
