import { Surface } from "@webprodigies/flute";
import { RealApp } from "../../demo/RealApp";

export default function Scene_packageintel() {
  return (
    <Surface id="page" style={{ width: 1760, height: 800, overflow: "hidden", maskImage: "linear-gradient(to bottom, #000 88%, transparent)", background: "#141311" }}>
      <div style={{ zoom: 1.6, width: 1100, height: 500, overflow: "hidden" }}><RealApp route="/deliveries/a100c12b-0cac-44a5-8ba5-98baafa9c46e" offset={3075} hideNav={true} /></div>
    </Surface>
  );
}
