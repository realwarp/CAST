import { Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { Overview } from "./screens/Overview";
import { Deliveries } from "./screens/Deliveries";
import { CreateDelivery } from "./screens/CreateDelivery";
import { DeliveryWorkspace } from "./screens/DeliveryWorkspace";
import { Findings } from "./screens/Findings";
import { Reports } from "./screens/Reports";
import { Settings } from "./screens/Settings";

export default function App() {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Overview />} />
        <Route path="/deliveries" element={<Deliveries />} />
        <Route path="/deliveries/new" element={<CreateDelivery />} />
        <Route path="/deliveries/:id" element={<DeliveryWorkspace />} />
        <Route path="/findings" element={<Findings />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/settings" element={<Settings />} />
        <Route
          path="*"
          element={
            <div className="panel">
              <div className="panel-body">
                <h1 tabIndex={-1} className="text-base font-640 text-ink outline-none">Page not found</h1>
                <p className="mt-2 max-w-[52ch] text-sm text-ink-2">
                  The address does not point to anything in CAST.
                </p>
              </div>
            </div>
          }
        />
      </Routes>
    </AppShell>
  );
}
