import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { api } from "../api/client";
import type { BackendHealth } from "../api/types";
import { EmptyState, Panel, StatusDot } from "../components/ui";

const modeLabels: Record<BackendHealth["mode"], string> = {
  native_sglang: "Native SGLang",
  mock_native: "Mock native",
  hf_local: "HF query only",
  proxy: "OpenAI proxy",
};

function capability(value: boolean) {
  return value ? <span className="status-pill"><StatusDot status="ok" /> Yes</span> : <span className="status-pill"><StatusDot status="muted" /> No</span>;
}

export function BackendsPage() {
  const queryClient = useQueryClient();
  const backends = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const check = useMutation({
    mutationFn: (id: string) => api.checkBackend(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["backends"] }),
  });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Model routing</span>
          <h1>Backends</h1>
          <p className="page-subtitle">Capability profiles distinguish native PGuard inference from plain OpenAI-compatible proxies.</p>
        </div>
        <button className="button" onClick={() => backends.refetch()} disabled={backends.isFetching}><RefreshCw size={14} /> Refresh all</button>
      </header>

      {backends.isError && <div className="error-box">{backends.error.message}</div>}
      {check.isError && <div className="error-box">{check.error.message}</div>}
      {backends.data?.backends.length ? (
        <div className="grid three">
          {backends.data.backends.map((backend) => (
            <Panel key={backend.backend_id} title={backend.label} aside={<span className="inline"><StatusDot status={backend.status} /> {backend.status}</span>}>
              <div className="stack">
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Type</span><span>{backend.type}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Mode</span><span>{modeLabels[backend.mode]}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Model</span><span className="truncate" style={{ maxWidth: 160 }}>{backend.model ?? "—"}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Variant</span><span>{backend.variant ?? "—"}</span></div>
                <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Guard head</span><span className="truncate" style={{ maxWidth: 160 }}>{backend.guard_head ?? "—"}</span></div>
                <div className="status-row">
                  {capability(backend.guard_logits)}
                  {capability(backend.native_streaming)}
                  {capability(backend.query_scoring)}
                </div>
                {backend.detail && <div className="hint">{backend.detail}</div>}
                <button className="button" onClick={() => check.mutate(backend.backend_id)} disabled={check.isPending}>Test connection</button>
              </div>
            </Panel>
          ))}
        </div>
      ) : !backends.isLoading && <EmptyState>No backends configured.</EmptyState>}
    </div>
  );
}
