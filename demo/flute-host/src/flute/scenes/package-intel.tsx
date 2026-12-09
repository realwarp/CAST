import { Surface } from "@webprodigies/flute";
import { RealApp } from "../../demo/RealApp";

export default function Scene_packageintel() {
  return (
    <Surface id="page" style={{ width: 1200, height: 800, overflow: "hidden", background: "#141311" }}>
      <RealApp route="/deliveries/a100c12b-0cac-44a5-8ba5-98baafa9c46e" offset={3010} hideNav={true} />
    </Surface>
  );
}
