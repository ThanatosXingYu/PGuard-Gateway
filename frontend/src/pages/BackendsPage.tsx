import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { api } from "../api/client";
import type { BackendHealth } from "../api/types";
import { EmptyState, Panel, StatusDot } from "../components/ui";
import { useI18n } from "../i18n";

export function BackendsPage() {
  const { t, value } = useI18n();
  const [lastCheck, setLastCheck] = useState<BackendHealth | null>(null);
  const queryClient = useQueryClient();
  const backends = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const check = useMutation({
    mutationFn: (id: string) => api.checkBackend(id),
    onSuccess: (status) => {
      setLastCheck(status);
      queryClient.invalidateQueries({ queryKey: ["backends"] });
    },
  });
  const modeLabel = (mode: BackendHealth["mode"]) => ({
    native_sglang: t("native"),
    mock_native: t("mockNative"),
    hf_local: t("hfQueryOnly"),
    proxy: t("proxyMode"),
  })[mode];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("backendRouting")}</span>
          <h1>{t("backends")}</h1>
          <p className="page-subtitle">{t("backendSubtitle")}</p>
        </div>
        <button className="button" onClick={() => backends.refetch()} disabled={backends.isFetching}><RefreshCw size={14} /> {t("refreshAll")}</button>
      </header>

      {backends.isError && <div className="error-box">{backends.error.message}</div>}
      {check.isError && <div className="error-box">{check.error.message}</div>}
      {backends.data?.backends.length ? (
        <div className="grid three">
          {backends.data.backends.map((backend) => (
          <Panel key={backend.backend_id} title={backend.label} aside={<span className="inline"><StatusDot status={backend.status} /> {value(backend.status)}</span>}>
              <div className="stack">
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("backendType")}</span><span>{backend.type}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("mode")}</span><span>{modeLabel(backend.mode)}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("modelName")}</span><span className="truncate" style={{ maxWidth: 160 }}>{backend.model ?? "—"}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("variantName")}</span><span>{backend.variant ?? "—"}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("guardHead")}</span><span className="truncate" style={{ maxWidth: 160 }}>{backend.guard_head ?? "—"}</span></div>
                <div className="status-row">
                  <span className="status-pill"><StatusDot status={backend.guard_logits ? "ok" : "muted"} /> {t("guardLogits")}</span>
                  <span className="status-pill"><StatusDot status={backend.native_streaming ? "ok" : "muted"} /> {t("streaming")}</span>
                  <span className="status-pill"><StatusDot status={backend.query_scoring ? "ok" : "muted"} /> {t("queryScoring")}</span>
                </div>
                {backend.detail && <div className="hint">{backend.detail}</div>}
                {lastCheck?.backend_id === backend.backend_id && (
                  <div className={lastCheck.status === "ok" ? "success-box" : "error-box"}>
                    {t("connectionPassed")} · {value(lastCheck.status)}
                    {lastCheck.checked_at && <span className="hint"> · {t("checkedAt")} {new Date(lastCheck.checked_at).toLocaleTimeString()}</span>}
                  </div>
                )}
                <button className="button" onClick={() => check.mutate(backend.backend_id)} disabled={check.isPending}>{t("connectionCheck")}</button>
              </div>
            </Panel>
          ))}
        </div>
      ) : !backends.isLoading && <EmptyState>{t("noConfiguredBackends")}</EmptyState>}
    </div>
  );
}
