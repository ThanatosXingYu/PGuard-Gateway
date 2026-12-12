import { useQuery } from "@tanstack/react-query";
import { Activity, BarChart3, Coins, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { api } from "../api/client";
import { EmptyState, Panel, Skeleton } from "../components/ui";
import { useWords } from "../words";

function compact(value: number) {
  return new Intl.NumberFormat(undefined, {notation: "compact", maximumFractionDigits: 1}).format(value);
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

export function UsagePage() {
  const { w } = useWords();
  const [days, setDays] = useState(14);
  const usage = useQuery({
    queryKey: ["usage", days],
    queryFn: () => api.usage(days),
    refetchInterval: 30_000,
  });
  const totals = usage.data?.totals;
  const maxDailyTokens = Math.max(1, ...(usage.data?.daily.map((item) => item.total_tokens) ?? [1]));

  return (
    <div className="page usage-page">
      <header className="page-head">
        <div>
          <h1>{w("用量与成本", "Usage & cost")}</h1>
          <p className="page-subtitle">{w("按模型、密钥和日期查看 Token、费用、失败率与额度消耗。", "Review tokens, cost, failures and quota usage by model, key and date.")}</p>
        </div>
        <div className="action-line">
          <div className="segmented">
            {[7, 14, 30].map((value) => (
              <button type="button" key={value} className={days === value ? "active" : ""}
                onClick={() => setDays(value)}>{value} {w("天", "days")}</button>
            ))}
          </div>
          <button className="icon-button" title={w("刷新", "Refresh")} aria-label={w("刷新", "Refresh")}
            disabled={usage.isFetching} onClick={() => void usage.refetch()}><RefreshCw size={15}/></button>
        </div>
      </header>

      {usage.isError && <div className="error-box" role="alert">
        {w("无法读取用量数据。", "Usage data could not be loaded.")}
        <button className="button" onClick={() => void usage.refetch()}>{w("重试", "Retry")}</button>
      </div>}
      {usage.isLoading ? <Skeleton panel lines={6}/> : (
        <>
          <div className="grid metrics usage-metrics">
            <div className="metric accent">
              <div className="metric-label"><Activity size={15}/>{w("请求数", "Requests")}</div>
              <div className="metric-value">{totals?.requests ?? 0}</div>
              <div className="metric-note">{days} {w("天累计", "day total")}</div>
            </div>
            <div className="metric">
              <div className="metric-label"><BarChart3 size={15}/>{w("总 Token", "Total tokens")}</div>
              <div className="metric-value">{compact(totals?.total_tokens ?? 0)}</div>
              <div className="metric-note">{compact(totals?.input_tokens ?? 0)} in · {compact(totals?.output_tokens ?? 0)} out</div>
            </div>
            <div className="metric">
              <div className="metric-label"><Coins size={15}/>{w("估算费用", "Estimated cost")}</div>
              <div className="metric-value">{totals?.pricing_complete ? (totals.cost ?? 0).toFixed(4) : "—"}</div>
              <div className="metric-note">{totals?.pricing_complete
                ? w("按模型单价计算", "Calculated from model prices")
                : w("部分模型尚未配置单价", "Some models have no pricing")}</div>
            </div>
            <div className="metric warn">
              <div className="metric-label"><TriangleAlert size={15}/>{w("失败率", "Failure rate")}</div>
              <div className="metric-value">{percent(totals?.failure_rate ?? 0)}</div>
              <div className="metric-note">{totals?.failures ?? 0} {w("次失败", "failures")}</div>
            </div>
          </div>

          <Panel title={w("每日 Token 趋势", "Daily token trend")} aside={<span>{w("输入与输出合计", "Input and output combined")}</span>}>
            {usage.data?.daily.length ? (
              <div className="usage-chart" role="img" aria-label={w("每日 Token 趋势图", "Daily token trend chart")}>
                {usage.data.daily.map((item) => (
                  <div className="usage-bar-column" key={item.date}>
                    <span className="usage-bar-value">{compact(item.total_tokens)}</span>
                    <div className="usage-bar-track">
                      <span style={{height: `${Math.max(3, (item.total_tokens / maxDailyTokens) * 100)}%`}} />
                    </div>
                    <small>{item.date.slice(5)}</small>
                  </div>
                ))}
              </div>
            ) : <EmptyState>{w("所选时间范围内没有请求。", "No requests in this period.")}</EmptyState>}
          </Panel>

          <Panel title={w("按模型", "By model")}>
            {usage.data?.by_model.length ? (
              <>
                <div className="table-wrap usage-desktop-table">
                  <table className="usage-table">
                    <thead><tr><th>{w("模型", "Model")}</th><th>{w("请求", "Requests")}</th><th>Input</th><th>Output</th><th>{w("费用", "Cost")}</th><th>{w("失败率", "Failure rate")}</th></tr></thead>
                    <tbody>
                      {usage.data.by_model.map((item) => (
                        <tr key={`${item.backend_id}:${item.model}`}>
                          <td><strong>{item.label}</strong><small className="mono">{item.model}</small></td>
                          <td className="mono">{item.requests}</td>
                          <td className="mono">{compact(item.input_tokens)}</td>
                          <td className="mono">{compact(item.output_tokens)}</td>
                          <td className="mono">{item.pricing_complete ? item.cost.toFixed(4) : "—"}</td>
                          <td>{percent(item.failure_rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="usage-mobile-list">
                  {usage.data.by_model.map((item) => (
                    <article key={`${item.backend_id}:${item.model}`}>
                      <header><strong>{item.label}</strong><span>{item.requests} {w("请求", "requests")}</span></header>
                      <code>{item.model}</code>
                      <div><span>Input <b>{compact(item.input_tokens)}</b></span><span>Output <b>{compact(item.output_tokens)}</b></span></div>
                      <footer><span>{w("费用", "Cost")} {item.pricing_complete ? item.cost.toFixed(4) : "—"}</span><span>{w("失败率", "Failure rate")} {percent(item.failure_rate)}</span></footer>
                    </article>
                  ))}
                </div>
              </>
            ) : <EmptyState>{w("暂无模型用量。", "No model usage yet.")}</EmptyState>}
          </Panel>

          <Panel title={w("按应用密钥", "By API key")}>
            {usage.data?.by_key.length ? (
              <>
                <div className="table-wrap usage-desktop-table">
                  <table className="usage-table">
                    <thead><tr><th>{w("密钥", "Key")}</th><th>{w("请求", "Requests")}</th><th>Token</th><th>{w("额度消耗", "Quota use")}</th><th>{w("费用", "Cost")}</th><th>{w("失败率", "Failure rate")}</th></tr></thead>
                    <tbody>
                      {usage.data.by_key.map((item) => (
                        <tr key={item.application_id}>
                          <td><strong>{item.name}</strong><small className="mono">{item.application_id}</small></td>
                          <td className="mono">{item.requests}<small>{w(`今日 ${item.requests_today}`, `today ${item.requests_today}`)}</small></td>
                          <td className="mono">{compact(item.total_tokens)}</td>
                          <td>{item.daily_quota == null
                            ? w("不限", "Unlimited")
                            : <><span>{percent(item.quota_used_percent ?? 0)}</span><small>{item.requests_today}/{compact(item.daily_quota)}</small></>}</td>
                          <td className="mono">{item.pricing_complete ? item.cost.toFixed(4) : "—"}</td>
                          <td>{percent(item.failure_rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="usage-mobile-list">
                  {usage.data.by_key.map((item) => (
                    <article key={item.application_id}>
                      <header><strong>{item.name}</strong><span>{item.requests} {w("请求", "requests")}</span></header>
                      <code>{item.application_id}</code>
                      <div><span>Token <b>{compact(item.total_tokens)}</b></span><span>{w("今日", "Today")} <b>{item.requests_today}</b></span></div>
                      <footer>
                        <span>{w("额度", "Quota")} {item.daily_quota == null ? w("不限", "Unlimited") : percent(item.quota_used_percent ?? 0)}</span>
                        <span>{w("失败率", "Failure rate")} {percent(item.failure_rate)}</span>
                      </footer>
                    </article>
                  ))}
                </div>
              </>
            ) : <EmptyState>{w("暂无应用密钥用量。", "No application-key usage yet.")}</EmptyState>}
          </Panel>
        </>
      )}
    </div>
  );
}
