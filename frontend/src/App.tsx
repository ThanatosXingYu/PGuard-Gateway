import { Route, Routes } from "react-router-dom";

import { Shell } from "./layouts/Shell";
import { BackendsPage } from "./pages/BackendsPage";
import { EvaluationPage } from "./pages/EvaluationPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PlaygroundPage } from "./pages/PlaygroundPage";
import { PoliciesPage } from "./pages/PoliciesPage";
import { RequestsPage } from "./pages/RequestsPage";

export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<OverviewPage />} />
        <Route path="playground" element={<PlaygroundPage />} />
        <Route path="policies" element={<PoliciesPage />} />
        <Route path="requests" element={<RequestsPage />} />
        <Route path="backends" element={<BackendsPage />} />
        <Route path="evaluations" element={<EvaluationPage />} />
      </Route>
    </Routes>
  );
}
