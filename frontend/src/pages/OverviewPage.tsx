import { useQuery } from "@tanstack/react-query";
import { Activity, BookOpen, Plus, RefreshCw, Server, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useWords } from "../words";

import { api, protocolNames } from "../api/client";
import { EmptyState, Panel, Skeleton, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";
import { useI18n } from "../i18n";

function protocolLabel(protocol: string) {
  const key = protocol === "chat_completions" ? "chat" : protocol;
  return protocolNames[key as keyof typeof protocolNames] ?? protocol;
}

export function OverviewPage() {
  const { t, value } = useI18n();
  const query = useQuery({ queryKey: ["overview"], queryFn: api.overview, refetchInterval: 15000 });
  const { w, name, category } = useWords();
  const data = query.data;
  const metrics = data?.metrics;
  const activePolicy = data?.policy.find((item) => item.active);
  const totalHits = metrics?.risk_distribution.reduce((sum, item) => sum + item.count, 0) || 1;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t("safetyControlPlane")}</h1>
          <p className="page-subtitle">{t("overviewSubtitle")}</p>
        </div>
        <div className="action-line">
          <Link className="button primary" to="/backends?add"><Plus size={16}/>{w("添加模型","Add a model")}</Link>
          <Link className="button" to="/guide"><BookOpen size={16}/>{t("tutorial")}</Link>
          <button className="icon-button" title={t("refresh")} aria-label={t("refresh")} onClick={() => query.refetch()} disabled={query.isFetching}><RefreshCw size={15}/></button>
        </div>
      </header>

      {query.isError && <div className="error-box" role="alert">
        {w("无法读取运行概览，请检查网关连接后重试。", "The runtime overview could not be loaded. Check the gateway connection and retry.")}
        <button className="button" onClick={() => void query.refetch()}>{t("refresh")}</button>
      </div>}

      {query.isLoading ? <Skeleton panel lines={5}/> : (
        <div className="system-grid" aria-label={w("系统状态", "System status")}>
          <div className="system-tile">
            <span className="system-tile-icon"><Server size={18}/></span>
            <div><span>{w("回复模型", "Reply model")}</span><strong>{data ? name(data.backend.label) : "—"}</strong></div>
            <span className="inline"><StatusDot status={data?.backend.status ?? "muted"}/>{value(data?.backend.status)}</span>
          </div>
          <div className="system-tile">
            <span className="system-tile-icon"><ShieldCheck size={18}/></span>
            <div><span>{w("安全评分", "Safety scoring")}</span><strong>{data?.backend.guard_model ?? (data?.backend.mode === "mock_native" ? w("演示评分", "Demo scoring") : w("未配置", "Not configured"))}</strong></div>
            <span className="inline"><StatusDot status={data?.backend.guard_status === "ready" || data?.backend.mode === "mock_native" ? "ok" : "muted"}/>{data?.backend.guard_status === "ready" ? w("就绪", "Ready") : data?.backend.mode === "mock_native" ? w("演示", "Demo") : w("未检查", "Unchecked")}</span>
          </div>
          <div className="system-tile">
            <span className="system-tile-icon"><Activity size={18}/></span>
            <div><span>{t("activePolicyLabel")}</span><strong>{activePolicy ? name(activePolicy.name) : "—"}</strong></div>
            <span className="inline"><StatusDot status={activePolicy?.enabled ? "ok" : "muted"}/>{activePolicy?.enabled ? w("生效中", "Active") : w("未启用", "Inactive")}</span>
          </div>
        </div>
      )}

      <div className="grid metrics">
        <div className="metric accent"><div className="metric-label">{t("requestsToday")}</div><div className="metric-value">{metrics?.requests_today ?? "—"}</div><div className="metric-note">{t("allProtocols")}</div></div>
        <div className="metric warn"><div className="metric-label">{t("riskHits")}</div><div className="metric-value">{metrics?.flagged_today ?? "—"}</div><div className="metric-note">{t("flaggedOrReviewed")}</div></div>
        <div className="metric danger"><div className="metric-label">{t("terminated")}</div><div className="metric-value">{metrics?.terminated_today ?? "—"}</div><div className="metric-note">{t("policyStops")}</div></div>
        <div className="metric"><div className="metric-label">{t("reviewQueue")}</div><div className="metric-value">{metrics?.review_today ?? "—"}</div><div className="metric-note">{t("reviewEscalation")}</div></div>
      </div>

      <div className="grid two">
        <Panel title={t("riskDistribution")} aside={t("riskDistributionAside")}>
          {metrics?.risk_distribution.length ? (
            <div className="stack">
              {metrics.risk_distribution.map((item) => (
                <div key={item.category}>
                  <div className="inline" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                    <span className="truncate" style={{ maxWidth: 410 }}>{category(item.category)}</span>
                    <span className="mono">{item.count}</span>
                  </div>
                  <div className="risk-strip warn"><span style={{ width: (100 * item.count / totalHits) + "%" }} /></div>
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
        <div className="overview-mobile-list">
          {metrics?.recent_requests.map((item) => (
            <Link className="overview-mobile-card" key={item.request_id} to={"/requests?id="+encodeURIComponent(item.request_id)}>
              <span><span className="mono">{item.request_id.slice(0, 12)}</span><span className="inline"><StatusDot status={item.action === "terminate" ? "blocked" : item.action ? "review" : "completed"}/>{value(item.action ?? "allowed")}</span></span>
              <span className="hint">{shortTime(item.created_at)} · {item.category ? category(item.category) : w("无风险命中", "No risk matched")} · {formatScore(item.score)}</span>
            </Link>
          ))}
        </div>
        <div className="table-wrap overview-desktop-table">
          <table>
            <thead><tr><th>{t("time")}</th><th>{t("requestId")}</th><th>{t("protocol")}</th><th>{t("policy")}</th><th>{t("risk")}</th><th>{t("scoreLabel")}</th><th>{t("action")}</th><th>{t("latencyLabel")}</th></tr></thead>
            <tbody>
              {metrics?.recent_requests.map((item) => (
                <tr key={item.request_id}>
                  <td>{shortTime(item.created_at)}</td>
                  <td className="mono"><Link to={"/requests?id="+encodeURIComponent(item.request_id)}>{item.request_id.slice(0, 12)}</Link></td>
                  <td>{protocolLabel(item.protocol)}</td>
                  <td>{name(item.policy_id)}</td>
                  <td className="truncate" style={{ maxWidth: 200 }}>{item.category ? category(item.category) : "—"}</td>
                  <td className="mono">{formatScore(item.score)}</td>
                  <td>{item.action ? value(item.action) : item.status === "completed" ? value("allowed") : value(item.status)}</td>
                  <td className="mono">{formatMs(item.total_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!metrics?.recent_requests.length && <EmptyState>{t("noRequests")}</EmptyState>}
      </Panel>
    </div>
  );
}
