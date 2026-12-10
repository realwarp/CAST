import { Surface } from "@webprodigies/flute";
import { RealApp } from "../../demo/RealApp";

export default function Scene_findings() {
  return (
    <Surface id="page" style={{ width: 1760, height: 800, overflow: "hidden", maskImage: "linear-gradient(to bottom, #000 88%, transparent)", background: "#141311" }}>
      <div style={{ zoom: 1.6, width: 1100, height: 500, overflow: "hidden" }}><RealApp route="/findings" offset={0} hideNav={false} /></div>
    </Surface>
  );
}
