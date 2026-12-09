import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import "@fontsource-variable/archivo";
import "@fontsource/fragment-mono/400.css";
import "./host.css";
import App from "../../../apps/web/src/App";
import { FluteProjectPreview } from "./flute/ProjectPreview";

createRoot(document.getElementById("root")!).render(
  <FluteProjectPreview enabled={import.meta.env.DEV}>
    <MemoryRouter initialEntries={["/"]}>
      <App />
    </MemoryRouter>
  </FluteProjectPreview>,
);
