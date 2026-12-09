import { Surface } from "@webprodigies/flute";
import { RealApp } from "../../demo/RealApp";

export default function Scene_overview() {
  return (
    <Surface id="page" style={{ width: 1400, height: 800, overflow: "hidden", background: "#141311" }}>
      <RealApp route="/" offset={0} hideNav={false} />
    </Surface>
  );
}
