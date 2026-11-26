import { Route, Routes } from "react-router-dom";

import { Shell } from "./layouts/Shell";
import { LoginPage } from "./pages/LoginPage";
import { useAuth } from "./auth";
import { BackendsPage } from "./pages/BackendsPage";
import { EvaluationPage } from "./pages/EvaluationPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PlaygroundPage } from "./pages/PlaygroundPage";
import { PoliciesPage } from "./pages/PoliciesPage";
import { RequestsPage } from "./pages/RequestsPage";
import { ProvidersPage } from "./pages/ProvidersPage";
import { SettingsPage } from "./pages/SettingsPage";
import { GuidePage } from "./pages/GuidePage";

export function App() {
  const { token } = useAuth();
  if (!token) return <LoginPage />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<OverviewPage />} />
        <Route path="playground" element={<PlaygroundPage />} />
        <Route path="policies" element={<PoliciesPage />} />
        <Route path="requests" element={<RequestsPage />} />
        <Route path="backends" element={<BackendsPage />} />
        <Route path="evaluations" element={<EvaluationPage />} />
        <Route path="providers" element={<ProvidersPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="guide" element={<GuidePage />} />
      </Route>
    </Routes>
  );
}
