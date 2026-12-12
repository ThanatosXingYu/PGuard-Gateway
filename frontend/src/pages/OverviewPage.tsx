import { useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";

import { api, protocolNames } from "../api/client";
import { EmptyState, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";
import { useI18n } from "../i18n";
import { useWords } from "../words";

function protocolLabel(protocol: string) {
  const key = protocol === "chat_completions" ? "chat" : protocol;
  return protocolNames[key as keyof typeof protocolNames] ?? protocol;
}

export function OverviewPage() {
  const { t, value } = useI18n();
  const { w, name, category } = useWords();
  const overview = useQuery({ queryKey: ["overview"], queryFn: api.overview, refetchInterval: 15_000 });
  const usage = useQuery({ queryKey: ["overview-usage"], queryFn: () => api.usage(7), refetchInterval: 30_000 });
  const data = overview.data;
  const metrics = data?.metrics;
  const activePolicy = data?.policy.find((item) => item.active);
  const totalHits = metrics?.risk_distribution.reduce((sum, item) => sum + item.count, 0) || 1;
  const usageByDate = new Map((usage.data?.daily ?? []).map((item) => [item.date, item]));
  const daily = Array.from({length: 7}, (_, index) => {
    const value = new Date();
    value.setDate(value.getDate() - (6 - index));
    const date = [
      value.getFullYear(),
      String(value.getMonth() + 1).padStart(2, "0"),
      String(value.getDate()).padStart(2, "0"),
    ].join("-");
    return usageByDate.get(date) ?? {
      date,
      requests: 0,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      failures: 0,
      failure_rate: 0,
      cost: 0,
      pricing_complete: true,
      priced_tokens: 0,
    };
  });
  const maxTokens = Math.max(1, ...daily.map((item) => item.total_tokens));
  const attention = [
    metrics?.review_today ? {
      key: "review",
      label: w("待复核", "Review queue"),
      detail: w("复核或升级请求需要人工确认", "Requests marked for review or escalation"),
      value: metrics.review_today,
    } : null,
    metrics?.flagged_today ? {
      key: "risk",
      label: w("风险命中", "Risk hits"),
      detail: w("今日触发风险规则的请求", "Requests that matched risk rules today"),
      value: metrics.flagged_today,
    } : null,
    metrics?.terminated_today ? {
      key: "blocked",
      label: w("已终止", "Terminated"),
      detail: w("策略在输入或生成阶段终止", "Stopped by policy at input or generation"),
      value: metrics.terminated_today,
    } : null,
  ].filter(Boolean) as Array<{key: string; label: string; detail: string; value: number}>;

  return (
    <div className="page overview-page">
      <header className="page-head">
        <div>
          <h1>{t("safetyControlPlane")}</h1>
          <p className="page-subtitle">{t("overviewSubtitle")}</p>
        </div>
        <div className="action-line">
          <Link className="button primary" to="/backends?add"><Plus size={14}/>{w("添加模型", "Add model")}</Link>
          <button className="icon-button" title={t("refresh")} aria-label={t("refresh")}
            onClick={() => { void overview.refetch(); void usage.refetch(); }} disabled={overview.isFetching}>
            <RefreshCw size={14}/>
          </button>
        </div>
      </header>

      {overview.isError && <div className="error-box" role="alert">
        {w("无法读取运行状态。", "Runtime status could not be loaded.")}
        <button className="button" onClick={() => void overview.refetch()}>{t("refresh")}</button>
      </div>}

      <section className="overview-health" aria-label={w("系统健康", "System health")}>
        <div className="ops-section-head">
          <h2>{w("系统健康", "System health")}</h2>
          <Link to="/model-health">{w("查看健康历史", "View health history")}</Link>
        </div>
        <div className="system-grid">
          <div className="system-tile">
            <div>
              <span>{w("回复模型", "Reply model")}</span>
              <strong>{data ? name(data.backend.label) : "—"}</strong>
              <small className="inline"><StatusDot status={data?.backend.status ?? "muted"}/>{value(data?.backend.status)}</small>
            </div>
          </div>
          <div className="system-tile">
            <div>
              <span>{w("安全评分", "Safety scoring")}</span>
              <strong>{data?.backend.guard_model ?? (data?.backend.mode === "mock_native" ? w("演示评分", "Demo scoring") : w("未配置", "Not configured"))}</strong>
              <small className="inline"><StatusDot status={data?.backend.guard_status === "ready" || data?.backend.mode === "mock_native" ? "ok" : "muted"}/>{data?.backend.guard_status === "ready" ? w("就绪", "Ready") : data?.backend.mode === "mock_native" ? w("演示", "Demo") : w("未检查", "Unchecked")}</small>
            </div>
          </div>
          <div className="system-tile">
            <div>
              <span>{t("activePolicyLabel")}</span>
              <strong>{activePolicy ? name(activePolicy.name) : "—"}</strong>
              <small className="inline"><StatusDot status={activePolicy?.enabled ? "ok" : "muted"}/>{activePolicy?.enabled ? w("生效中", "Active") : w("未启用", "Inactive")}</small>
            </div>
          </div>
        </div>
      </section>

      <div className="grid metrics">
        <div className="metric accent"><div className="metric-label">{t("requestsToday")}</div><div className="metric-value">{metrics?.requests_today ?? "—"}</div><div className="metric-note">{t("allProtocols")}</div></div>
        <div className="metric warn"><div className="metric-label">{t("riskHits")}</div><div className="metric-value">{metrics?.flagged_today ?? "—"}</div><div className="metric-note">{t("flaggedOrReviewed")}</div></div>
        <div className="metric danger"><div className="metric-label">{t("terminated")}</div><div className="metric-value">{metrics?.terminated_today ?? "—"}</div><div className="metric-note">{t("policyStops")}</div></div>
        <div className="metric"><div className="metric-label">{t("reviewQueue")}</div><div className="metric-value">{metrics?.review_today ?? "—"}</div><div className="metric-note">{t("reviewEscalation")}</div></div>
      </div>

      <div className="overview-workspace">
        <div className="overview-main">
          <section className="ops-section">
            <div className="ops-section-head">
              <h2>{w("待处理事项", "Needs attention")}</h2>
              <span>{attention.length ? `${attention.length} ${w("项", "items")}` : w("无待处理项", "Clear")}</span>
            </div>
            {attention.length ? <div className="attention-list">
              {attention.map((item) => (
                <Link className="attention-row" to="/requests" key={item.key}>
                  <strong>{item.value}</strong>
                  <span>{item.label} · {item.detail}</span>
                  <em>{w("查看审计", "Open audit")} →</em>
                </Link>
              ))}
            </div> : <div className="attention-clear">
              {w("当前没有待复核、风险命中或终止请求。", "No review items, risk hits or terminated requests.")}
            </div>}
          </section>

          <section className="ops-section">
            <div className="ops-section-head">
              <h2>{t("riskDistribution")}</h2>
              <span>{t("riskDistributionAside")}</span>
            </div>
            {metrics?.risk_distribution.length ? <div className="risk-bars">
              {metrics.risk_distribution.map((item) => (
                <div className="risk-bar-row" key={item.category}>
                  <span>{category(item.category)}<i><b style={{width: `${100 * item.count / totalHits}%`}}/></i></span>
                  <strong>{item.count}</strong>
                </div>
              ))}
            </div> : <EmptyState>{t("noRiskRecorded")}</EmptyState>}
          </section>
        </div>

        <aside className="overview-side">
          <section className="ops-section">
            <div className="ops-section-head">
              <h2>{w("近 7 天 Token 趋势", "7-day token trend")}</h2>
              <Link to="/usage">{w("详细用量", "Usage detail")}</Link>
            </div>
            {daily.length ? <div className="overview-trend" role="img" aria-label={w("近 7 天 Token 趋势", "7-day token trend")}>
              {daily.slice(-7).map((item) => (
                <div className="overview-trend-day" key={item.date} title={`${item.date} · ${item.total_tokens} token`}>
                  <span style={{height: `${Math.max(2, 100 * item.total_tokens / maxTokens)}%`}}/>
                  <small>{item.date.slice(5)}</small>
                </div>
              ))}
            </div> : <EmptyState>{w("暂无用量记录。", "No usage recorded.")}</EmptyState>}
          </section>

          <section className="ops-section">
            <div className="ops-section-head"><h2>{t("servingLatency")}</h2></div>
            <div className="ops-data-list">
              <div className="ops-data-row"><span>{t("p50Ttft")}</span><b>{formatMs(metrics?.p50_ttft_ms)}</b></div>
              <div className="ops-data-row"><span>{t("p95Ttft")}</span><b>{formatMs(metrics?.p95_ttft_ms)}</b></div>
              <div className="ops-data-row"><span>{t("p50Tpot")}</span><b>{formatMs(metrics?.p50_tpot_ms)}</b></div>
              <div className="ops-data-row"><span>{t("p95Tpot")}</span><b>{formatMs(metrics?.p95_tpot_ms)}</b></div>
            </div>
          </section>
        </aside>
      </div>

      <section className="ops-section">
        <div className="ops-section-head">
          <h2>{t("recentRequests")}</h2>
          <Link to="/requests">{w("全部审计", "All audit records")}</Link>
        </div>
        <div className="overview-mobile-list">
          {metrics?.recent_requests.slice(0, 8).map((item) => (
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
              {metrics?.recent_requests.slice(0, 8).map((item) => (
                <tr key={item.request_id}>
                  <td>{shortTime(item.created_at)}</td>
                  <td className="mono"><Link to={"/requests?id="+encodeURIComponent(item.request_id)}>{item.request_id.slice(0, 12)}</Link></td>
                  <td>{protocolLabel(item.protocol)}</td>
                  <td>{name(item.policy_id)}</td>
                  <td className="truncate" style={{maxWidth: 200}}>{item.category ? category(item.category) : "—"}</td>
                  <td className="mono">{formatScore(item.score)}</td>
                  <td>{item.action ? value(item.action) : item.status === "completed" ? value("allowed") : value(item.status)}</td>
                  <td className="mono">{formatMs(item.total_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!metrics?.recent_requests.length && <EmptyState>{t("noRequests")}</EmptyState>}
      </section>
    </div>
  );
}
