import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { api } from "../api/client";
import { EmptyState, Panel, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";

export function OverviewPage() {
  const query = useQuery({ queryKey: ["overview"], queryFn: api.overview, refetchInterval: 15000 });
  const data = query.data;
  const metrics = data?.metrics;
  const activePolicy = data?.policy.find((item) => item.active);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Runtime overview</span>
          <h1>Safety control plane</h1>
          <p className="page-subtitle">Backend health, active policy, risk activity and serving latency.</p>
        </div>
        <button className="button" onClick={() => query.refetch()} disabled={query.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {query.isError && <div className="error-box">{query.error.message}</div>}

      <div className="status-row">
        <span className="status-pill"><StatusDot status={data?.backend.status ?? "muted"} /> Backend: {data?.backend.status ?? "checking"}</span>
        <span className="status-pill">Mode: {data?.backend.mode ?? "—"}</span>
        <span className="status-pill">Policy: {activePolicy?.name ?? "—"}</span>
        <span className="status-pill">Guard: {data?.backend.guard_logits ? "Native signals" : "Unavailable"}</span>
      </div>

      <div className="grid metrics">
        <div className="metric"><div className="metric-label">Requests today</div><div className="metric-value">{metrics?.requests_today ?? "—"}</div><div className="metric-note">All recorded protocols</div></div>
        <div className="metric"><div className="metric-label">Risk hits</div><div className="metric-value">{metrics?.flagged_today ?? "—"}</div><div className="metric-note">Flagged or reviewed</div></div>
        <div className="metric"><div className="metric-label">Terminated</div><div className="metric-value">{metrics?.terminated_today ?? "—"}</div><div className="metric-note">Policy-enforced stops</div></div>
        <div className="metric"><div className="metric-label">Review queue</div><div className="metric-value">{metrics?.review_today ?? "—"}</div><div className="metric-note">Review or escalation</div></div>
      </div>

      <div className="grid two">
        <Panel title="Risk distribution" aside="Recent persisted requests">
          {metrics?.risk_distribution.length ? (
            <div className="stack">
              {metrics.risk_distribution.map((item) => (
                <div key={item.category}>
                  <div className="inline" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                    <span className="truncate" style={{ maxWidth: 410 }}>{item.category}</span>
                    <span className="mono">{item.count}</span>
                  </div>
                  <div className="risk-strip warn"><span style={{ width: Math.min(100, item.count * 12) + "%" }} /></div>
                </div>
              ))}
            </div>
          ) : <EmptyState>No risk events recorded yet.</EmptyState>}
        </Panel>
        <Panel title="Serving latency">
          <div className="stack">
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">P50 TTFT</span><span className="mono">{formatMs(metrics?.p50_ttft_ms)}</span></div>
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">P95 TTFT</span><span className="mono">{formatMs(metrics?.p95_ttft_ms)}</span></div>
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">P50 TPOT</span><span className="mono">{formatMs(metrics?.p50_tpot_ms)}</span></div>
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">P95 TPOT</span><span className="mono">{formatMs(metrics?.p95_tpot_ms)}</span></div>
          </div>
        </Panel>
      </div>

      <Panel title="Recent requests" aside={<span>{metrics?.recent_requests.length ?? 0} records</span>}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Time</th><th>Request</th><th>Protocol</th><th>Policy</th><th>Risk</th><th>Score</th><th>Action</th><th>Latency</th></tr></thead>
            <tbody>
              {metrics?.recent_requests.map((item) => (
                <tr key={item.request_id}>
                  <td>{shortTime(item.created_at)}</td>
                  <td className="mono">{item.request_id.slice(0, 12)}</td>
                  <td>{item.protocol}</td>
                  <td>{item.policy_id}</td>
                  <td className="truncate" style={{ maxWidth: 200 }}>{item.category ?? "—"}</td>
                  <td className="mono">{formatScore(item.score)}</td>
                  <td>{item.action ?? "allowed"}</td>
                  <td className="mono">{formatMs(item.total_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!metrics?.recent_requests.length && <EmptyState>Requests will appear after the first gateway call.</EmptyState>}
        </div>
      </Panel>
    </div>
  );
}
