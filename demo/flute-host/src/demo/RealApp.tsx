import { MemoryRouter } from "react-router-dom";
import App from "../../../../apps/web/src/App";

/**
 * The real CAST web app (apps/web/src, unmodified) started at one route. Data comes from the scratch CAST server via /api.
 * `offset` slides the page up so a lower section of a long page is in view; `hideNav` crops the left rail away.
 * Both are plain CSS (translate / negative margin); no content is changed.
 */
export function RealApp({ route, offset = 0, hideNav = false }: { route: string; offset?: number; hideNav?: boolean }) {
  return (
    <div style={{ transform: `translateY(-${offset}px)`, width: hideNav ? "calc(100% + 216px)" : "100%", marginLeft: hideNav ? -216 : 0 }}>
      <MemoryRouter initialEntries={[route]}>
        <App />
      </MemoryRouter>
    </div>
  );
}
