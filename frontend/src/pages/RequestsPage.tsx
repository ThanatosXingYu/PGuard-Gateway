import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type { RequestRecord } from "../api/types";
import { EmptyState, Panel, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";
import { useI18n } from "../i18n";
import { useWords } from "../words";

export function RequestsPage() {
  const { t, value } = useI18n();
  const { w, category } = useWords();
  const [paramsFromLink] = useSearchParams();
  const [search, setSearch] = useState(paramsFromLink.get("id") ?? "");
  const [action, setAction] = useState("");
  const [selected, setSelected] = useState<string | null>(paramsFromLink.get("id"));
  const [page, setPage] = useState(0);
  const pageSize = 20;
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (action) params.set("action", action);
  params.set("limit", String(pageSize));
  params.set("offset", String(page * pageSize));
  const suffix = params.toString() ? "?" + params.toString() : "";
  const list = useQuery({ queryKey: ["requests", search, action, page], queryFn: () => api.requests(suffix) });
  const detail = useQuery({
    queryKey: ["request", selected],
    queryFn: () => api.requestDetail(selected!),
    enabled: Boolean(selected),
  });
  const current: RequestRecord | undefined = detail.data ?? list.data?.items.find((item) => item.request_id === selected);
  const total = list.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("requestAudit")}</span>
          <h1>{t("requests")}</h1>
          <p className="page-subtitle">{t("requestsSubtitle")}</p>
        </div>
      </header>

      <div className="split">
        <div className="stack">
          <Panel title={t("actionFilter")}>
            <div className="toolbar">
              <div className="field" style={{ flex: 2 }}>
                <label>{t("filterId")}</label>
                <div className="inline"><Search size={14} /><input value={search} onChange={(event) => { setPage(0); setSearch(event.target.value); }} placeholder="req_..." /></div>
              </div>
              <div className="field">
                <label>{t("action")}</label>
                <select value={action} onChange={(event) => { setPage(0); setAction(event.target.value); }}>
                  <option value="">{t("allActions")}</option>
                  <option value="terminate">{value("terminate")}</option>
                  <option value="review">{value("review")}</option>
                  <option value="flag">{value("flag")}</option>
                  <option value="pass">{value("pass")}</option>
                </select>
              </div>
            </div>
          </Panel>
          <div className="pagination">
            <button className="button" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>{t("previousPage")}</button>
            <span>{t("page")} {page + 1} {t("pageOf")} {pageCount} · {total} {t("items")}</span>
            <button className="button" disabled={page + 1 >= pageCount} onClick={() => setPage((current) => current + 1)}>{t("nextPage")}</button>
          </div>
          {list.isError && <div className="error-box">{list.error.message}</div>}
          <Panel title={t("requestHistory")} aside={<span>{list.data?.items.length ?? 0}</span>}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>{t("time")}</th><th>ID</th><th>{t("securityMode")}</th><th>{t("stageLabel")}</th><th>{t("risk")}</th><th>{t("scoreLabel")}</th><th>{t("action")}</th><th>{t("statusLabel")}</th></tr></thead>
                <tbody>
                  {list.data?.items.map((item) => (
                    <tr key={item.request_id} onClick={() => setSelected(item.request_id)} style={{ cursor: "pointer" }}>
                      <td>{shortTime(item.created_at)}</td>
                      <td className="mono">{item.request_id.slice(0, 12)}</td>
                      <td>{item.mode}</td>
                      <td>{item.stage ?? "—"}</td>
                      <td className="truncate" style={{ maxWidth: 170 }}>{item.category ?? "—"}</td>
                      <td className="mono">{formatScore(item.score)}</td>
                      <td>{value(item.action ?? "allowed")}</td>
                      <td><span className="inline"><StatusDot status={item.status} /> {value(item.status)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!list.data?.items.length && <EmptyState>{t("noMatchingRequests")}</EmptyState>}
            </div>
          </Panel>
        </div>

        <div className="stack">
          <Panel title={t("requestDetail")} aside={current?.request_id ? <span className="mono">{current.request_id.slice(0, 12)}</span> : null}>
            {current ? (
              <div className="stack">
                <div className="risk-card">
                  <div className="risk-title"><span>{value(current.status)}</span><span className="risk-score">{formatScore(current.score)}</span></div>
                  <div className="risk-category">{current.category ? category(current.category) : w("没有命中风险规则","No rule matched")}</div>
                  <div className="risk-meta"><span>{value(current.stage)}</span><span>{value(current.action ?? "allowed")}</span><span>{t("firstHit")} {current.first_hit_token ?? "—"}</span></div>
                </div>
                <div className="stack">
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("protocol")}</span><span>{current.protocol}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{w("模型","Model")}</span><span>{current.model}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("backend")}</span><span>{current.backend_id}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("policy")}</span><span>{current.policy_id}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("promptHash")}</span><span className="mono">{current.prompt_hash.slice(0, 12)}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("tokensSent")}</span><span className="mono">{current.sent_tokens} / {current.output_tokens}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("ttftTpot")}</span><span className="mono">{formatMs(current.ttft_ms)} / {formatMs(current.tpot_ms)}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("total")}</span><span className="mono">{formatMs(current.total_ms)}</span></div>
                </div>
                <div>
                  <h2 style={{ marginBottom: 8 }}>{t("riskEvents")}</h2>
                  {current.risk_events.length ? (
                    <div className="event-list">
                      {current.risk_events.map((event, index) => (
                        <div className="event" key={index}>
                          <StatusDot status={event.action === "terminate" ? "blocked" : "review"} />
                          <div className="event-text"><strong>{value(event.stage)}</strong> · {event.category}<br /><span className="hint">{value(event.action)} · {formatScore(event.score)} · {t("threshold")} {formatScore(event.threshold)}</span></div>
                          <span className="event-time">t{event.token_index}</span>
                        </div>
                      ))}
                    </div>
                  ) : <EmptyState>{t("noRiskEventsRequest")}</EmptyState>}
                </div>
                <div className="hint">{t("rawTextPolicy")}</div>
              </div>
            ) : <EmptyState>{t("selectRequest")}</EmptyState>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
