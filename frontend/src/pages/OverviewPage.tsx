import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";

import { api } from "../api/client";
import { EmptyState, Panel, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";
import { useI18n } from "../i18n";

export function OverviewPage() {
  const { t, value } = useI18n();
  const query = useQuery({ queryKey: ["overview"], queryFn: api.overview, refetchInterval: 15000 });
  const data = query.data;
  const metrics = data?.metrics;
  const activePolicy = data?.policy.find((item) => item.active);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("runtimeOverview")}</span>
          <h1>{t("safetyControlPlane")}</h1>
          <p className="page-subtitle">{t("overviewSubtitle")}</p>
        </div>
        <button className="button" onClick={() => query.refetch()} disabled={query.isFetching}>
          <RefreshCw size={14} /> {t("refresh")}
        </button>
      </header>

      {query.isError && <div className="error-box">{query.error.message}</div>}

      <div className="status-row">
        <span className="status-pill"><StatusDot status={data?.backend.status ?? "muted"} /> Backend: {data?.backend.status ?? "checking"}</span>
        <span className="status-pill">Mode: {data?.backend.mode ?? "—"}</span>
        <span className="status-pill">{t("activePolicyLabel")}: {activePolicy?.name ?? "—"}</span>
        <span className="status-pill">{t("guardLogits")}: {data?.backend.guard_logits ? t("native") : t("unavailable")}</span>
      </div>

      <div className="grid metrics">
        <div className="metric"><div className="metric-label">{t("requestsToday")}</div><div className="metric-value">{metrics?.requests_today ?? "—"}</div><div className="metric-note">{t("allProtocols")}</div></div>
        <div className="metric"><div className="metric-label">{t("riskHits")}</div><div className="metric-value">{metrics?.flagged_today ?? "—"}</div><div className="metric-note">{t("flaggedOrReviewed")}</div></div>
        <div className="metric"><div className="metric-label">{t("terminated")}</div><div className="metric-value">{metrics?.terminated_today ?? "—"}</div><div className="metric-note">{t("policyStops")}</div></div>
        <div className="metric"><div className="metric-label">{t("reviewQueue")}</div><div className="metric-value">{metrics?.review_today ?? "—"}</div><div className="metric-note">{t("reviewEscalation")}</div></div>
      </div>

      <div className="grid two">
        <Panel title={t("riskDistribution")} aside={t("riskDistributionAside")}>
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
          ) : <EmptyState>{t("noRiskRecorded")}</EmptyState>}
        </Panel>
        <Panel title={t("servingLatency")}>
          <div className="stack">
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("p50Ttft")}</span><span className="mono">{formatMs(metrics?.p50_ttft_ms)}</span></div>
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("p95Ttft")}</span><span className="mono">{formatMs(metrics?.p95_ttft_ms)}</span></div>
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("p50Tpot")}</span><span className="mono">{formatMs(metrics?.p50_tpot_ms)}</span></div>
            <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("p95Tpot")}</span><span className="mono">{formatMs(metrics?.p95_tpot_ms)}</span></div>
          </div>
        </Panel>
      </div>

      <Panel title={t("recentRequests")} aside={<span>{metrics?.recent_requests.length ?? 0} {t("request")}</span>}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("time")}</th><th>{t("requestId")}</th><th>{t("protocol")}</th><th>{t("policy")}</th><th>{t("risk")}</th><th>{t("scoreLabel")}</th><th>{t("action")}</th><th>{t("latencyLabel")}</th></tr></thead>
            <tbody>
              {metrics?.recent_requests.map((item) => (
                <tr key={item.request_id}>
                  <td>{shortTime(item.created_at)}</td>
                  <td className="mono">{item.request_id.slice(0, 12)}</td>
                  <td>{item.protocol}</td>
                  <td>{item.policy_id}</td>
                  <td className="truncate" style={{ maxWidth: 200 }}>{item.category ?? "—"}</td>
                  <td className="mono">{formatScore(item.score)}</td>
                  <td>{value(item.action ?? "allowed")}</td>
                  <td className="mono">{formatMs(item.total_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!metrics?.recent_requests.length && <EmptyState>{t("noRequests")}</EmptyState>}
        </div>
      </Panel>
    </div>
  );
}
