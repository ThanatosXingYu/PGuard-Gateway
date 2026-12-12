import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Clock3, RefreshCw, RotateCw } from "lucide-react";
import { useState } from "react";

import { api } from "../api/client";
import { EmptyState, Skeleton, StatusDot, formatMs, shortTime } from "../components/ui";
import { useI18n } from "../i18n";
import { useWords } from "../words";

export function ModelHealthPage() {
  const { w } = useWords();
  const { value } = useI18n();
  const [hours, setHours] = useState(24);
  const history = useQuery({
    queryKey: ["backend-health-history", hours],
    queryFn: () => api.healthHistory(hours),
    refetchInterval: 30_000,
  });

  return (
    <div className="page health-page">
      <header className="page-head">
        <div>
          <h1>{w("模型健康", "Model health")}</h1>
          <p className="page-subtitle">{w("查看模型可用率、延迟、失败原因和恢复记录。", "Review availability, latency, failure reasons and recoveries.")}</p>
        </div>
        <div className="action-line">
          <div className="segmented">
            {[6, 24, 72].map((value) => (
              <button type="button" key={value} className={hours === value ? "active" : ""}
                onClick={() => setHours(value)}>{value}h</button>
            ))}
          </div>
          <button className="icon-button" title={w("刷新", "Refresh")} aria-label={w("刷新", "Refresh")}
            disabled={history.isFetching} onClick={() => void history.refetch()}><RefreshCw size={15}/></button>
        </div>
      </header>

      {history.isError && <div className="error-box" role="alert">
        {w("无法读取健康历史。", "Health history could not be loaded.")}
        <button className="button" onClick={() => void history.refetch()}>{w("重试", "Retry")}</button>
      </div>}
      {history.isLoading ? <Skeleton panel lines={8}/> : history.data?.items.length ? (
        <div className="health-list">
          {history.data.items.map((item) => {
            const recent = item.events.slice(-30);
            return (
              <section className="health-model" key={item.backend_id}>
                <header className="health-model-head">
                  <div>
                    <span className={`health-model-mark health-model-${item.last_status}`}><Activity size={17}/></span>
                    <div><h2>{item.label}</h2><code>{item.backend_id}</code></div>
                  </div>
                  <span className="inline"><StatusDot status={item.last_status}/>{value(item.last_status)}</span>
                </header>
                <div className="health-kpis">
                  <span><small>{w("可用率", "Availability")}</small><strong>{item.availability == null ? w("采集中", "Collecting") : `${(item.availability * 100).toFixed(2)}%`}</strong></span>
                  <span><small>P50</small><strong>{formatMs(item.p50_latency_ms)}</strong></span>
                  <span><small>P95</small><strong>{formatMs(item.p95_latency_ms)}</strong></span>
                  <span><small>{w("异常次数", "Incidents")}</small><strong>{item.incidents}</strong></span>
                  <span><small>{w("恢复次数", "Recoveries")}</small><strong>{item.recoveries}</strong></span>
                </div>
                <div className="health-timeline" aria-label={w(`${item.label} 的状态时间线`, `Status timeline for ${item.label}`)}>
                  {recent.length ? recent.map((event, index) => (
                    <span key={`${event.checked_at}-${index}`} className={`health-tick health-tick-${event.status}`}
                      title={`${new Date(event.checked_at).toLocaleString()} · ${value(event.status)}${event.detail ? ` · ${event.detail}` : ""}`} />
                  )) : <span className="health-timeline-empty">{w("等待首次检查", "Waiting for the first check")}</span>}
                </div>
                <div className="health-details">
                  <div className="health-events">
                    {item.events.slice(-6).reverse().map((event, index) => (
                      <div className="health-event" key={`${event.checked_at}-${index}`}>
                        <StatusDot status={event.status}/>
                        <span>{new Date(event.checked_at).toLocaleTimeString()}</span>
                        <span>{value(event.status)}</span>
                        <span className="mono">{formatMs(event.latency_ms)}</span>
                        {event.recovered && <span className="health-recovery"><RotateCw size={12}/>{w("已恢复", "Recovered")}</span>}
                        {event.incident && <span className="health-incident"><AlertTriangle size={12}/>{w("异常", "Incident")}</span>}
                      </div>
                    ))}
                    {!item.events.length && <span className="hint"><Clock3 size={13}/>{w("后台检查启动后会显示记录。", "Records appear after the background checks start.")}</span>}
                  </div>
                  <div className="health-failures">
                    <strong>{w("失败原因", "Failure reasons")}</strong>
                    {item.failure_reasons.length ? item.failure_reasons.slice(0, 4).map((reason) => (
                      <span key={reason.reason}><span>{reason.reason}</span><b>{reason.count}</b></span>
                    )) : <span className="hint">{w("当前范围内无失败。", "No failures in this range.")}</span>}
                  </div>
                </div>
                <footer className="health-foot">
                  <span>{item.samples} {w("个样本", "samples")}</span>
                  <span>{w("最后检查", "Last checked")} {item.last_checked_at ? shortTime(item.last_checked_at) : "—"}</span>
                </footer>
              </section>
            );
          })}
        </div>
      ) : <EmptyState>{w("暂无模型健康历史。", "No model health history yet.")}</EmptyState>}
    </div>
  );
}
