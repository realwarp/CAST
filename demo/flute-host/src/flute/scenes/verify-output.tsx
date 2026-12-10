import { Surface } from "@webprodigies/flute";
import verify from "../../../scratch/verify.json";

/** Real stdout of `node packages/release-record/verify.mjs` (captured by demo/record.mjs), set in a plain terminal-style panel. */
export default function VerifyOutput() {
  return (
    <Surface id="page" style={{ width: 1100, height: 420, background: "#0d0c0b", border: "1px solid #3a3632", padding: 32, boxSizing: "border-box", fontFamily: '"Fragment Mono", monospace', color: "#ece7dc", fontSize: 21, lineHeight: 1.6, overflow: "hidden" }}>
      <div style={{ color: "#b7afa2" }}>$ {verify.cmd}</div>
      <pre style={{ margin: "12px 0", whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{verify.stdout}{verify.stderr}</pre>
      <div style={{ color: verify.exit === 0 ? "#8fbe74" : "#e07862" }}>exit code {verify.exit}</div>
    </Surface>
  );
}
