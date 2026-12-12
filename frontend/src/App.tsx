import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { Shell } from "./layouts/Shell";
import { LoginPage } from "./pages/LoginPage";
import { useAuth } from "./auth";
import { Skeleton } from "./components/ui";

const OverviewPage = lazy(() => import("./pages/OverviewPage").then((module) => ({ default: module.OverviewPage })));
const PlaygroundPage = lazy(() => import("./pages/PlaygroundPage").then((module) => ({ default: module.PlaygroundPage })));
const BackendsPage = lazy(() => import("./pages/BackendsPage").then((module) => ({ default: module.BackendsPage })));
const KeysPage = lazy(() => import("./pages/KeysPage").then((module) => ({ default: module.KeysPage })));
const PoliciesPage = lazy(() => import("./pages/PoliciesPage").then((module) => ({ default: module.PoliciesPage })));
const RequestsPage = lazy(() => import("./pages/RequestsPage").then((module) => ({ default: module.RequestsPage })));
const EvaluationPage = lazy(() => import("./pages/EvaluationPage").then((module) => ({ default: module.EvaluationPage })));
const UsagePage = lazy(() => import("./pages/UsagePage").then((module) => ({ default: module.UsagePage })));
const ModelHealthPage = lazy(() => import("./pages/ModelHealthPage").then((module) => ({ default: module.ModelHealthPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const GuidePage = lazy(() => import("./pages/GuidePage").then((module) => ({ default: module.GuidePage })));

function page(component: ReactNode) {
  return <Suspense fallback={<Skeleton panel lines={9}/>}>{component}</Suspense>;
}

export function App() {
  const { token } = useAuth();
  if (!token) return <LoginPage />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={page(<OverviewPage />)} />
        <Route path="playground" element={page(<PlaygroundPage />)} />
        <Route path="policies" element={page(<PoliciesPage />)} />
        <Route path="requests" element={page(<RequestsPage />)} />
        <Route path="usage" element={page(<UsagePage />)} />
        <Route path="model-health" element={page(<ModelHealthPage />)} />
        <Route path="backends" element={page(<BackendsPage />)} />
        <Route path="keys" element={page(<KeysPage />)} />
        <Route path="evaluations" element={page(<EvaluationPage />)} />
        <Route path="providers" element={<Navigate to="/backends" replace />} />
        <Route path="settings" element={page(<SettingsPage />)} />
        <Route path="guide" element={page(<GuidePage />)} />
      </Route>
    </Routes>
  );
}
