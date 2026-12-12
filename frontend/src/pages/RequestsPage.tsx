import { useQuery } from "@tanstack/react-query";
import { FileText, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type { RequestRecord } from "../api/types";
import { EmptyState, Pagination, Panel, ProtectionChecks, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";
import { useI18n } from "../i18n";
import { useWords } from "../words";

export function RequestsPage() {
  const { t, value } = useI18n();
  const { w, category } = useWords();
  const [paramsFromLink, setParamsFromLink] = useSearchParams();
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const selected = paramsFromLink.get("id");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [page, setPage] = useState(0);
  const preferences = useQuery({ queryKey: ["preferences"], queryFn: api.preferences });
  const pageSize = preferences.data?.request_page_size ?? 20;
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (action) params.set("action", action);
  params.set("limit", String(pageSize));
  params.set("offset", String(page * pageSize));
  const suffix = params.toString() ? "?" + params.toString() : "";
  const list = useQuery({ queryKey: ["requests", search, action, page, pageSize], queryFn: () => api.requests(suffix) });
  const detail = useQuery({
    queryKey: ["request", selected],
    queryFn: () => api.requestDetail(selected!),
    enabled: Boolean(selected),
  });
  const current: RequestRecord | undefined = detail.data ?? list.data?.items.find((item) => item.request_id === selected);
  const total = list.data?.total ?? 0;
  useEffect(() => {
    const sheet = dialog.current;
    if (selected && sheet && !sheet.open) sheet.showModal();
    if (!selected && sheet?.open) {
      sheet.close();
      trigger.current?.focus();
    }
  }, [selected]);

  function select(id: string | null) {
    if (id && document.activeElement instanceof HTMLElement) trigger.current = document.activeElement;
    setParamsFromLink((previous) => {
      const next = new URLSearchParams(previous);
      if (id) next.set("id", id);
      else next.delete("id");
      return next;
    }, {replace: true});
  }

  return (
    <div className="page listing-page">
      <header className="page-head">
        <div>
          <h1>{t("requests")}</h1>
          <p className="page-subtitle">{t("requestsSubtitle")}</p>
        </div>
      </header>

      <div>
        <div className="stack">
          <Panel title={t("requestHistory")} aside={<span>{list.data?.items.length ?? 0} / {total}</span>}>
            <div className="toolbar request-filters">
              <div className="field" style={{ flex: 2 }}>
                <label>{t("filterId")}</label>
                <div className="search-control"><Search size={15} /><input value={search} onChange={(event) => { setPage(0); setSearch(event.target.value); }} placeholder="req_..." /></div>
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
              {(search || action) && <button className="button" onClick={() => { setSearch(""); setAction(""); setPage(0); }}>
                <X size={14}/>{w("清除筛选", "Clear filters")}
              </button>}
            </div>
            {list.isError && <div className="error-box" role="alert">
              {w("无法读取请求记录，请重试。", "Request records could not be loaded. Try again.")}
              <button className="button" onClick={() => void list.refetch()}>{w("重试", "Retry")}</button>
            </div>}
            <div className="request-mobile-list">
              {list.data?.items.map((item) => (
                <button type="button" className="request-mobile-card" key={item.request_id} onClick={() => select(item.request_id)}>
                  <span className="request-mobile-top">
                    <span className="mono">{item.request_id.slice(0, 12)}</span>
                    <span className="inline"><StatusDot status={item.status}/>{value(item.status)}</span>
                  </span>
                  <span className="request-mobile-meta">
                    <span>{shortTime(item.created_at)}</span>
                    <span>{value(item.mode)}</span>
                    <span>{item.category ? category(item.category) : w("无风险命中", "No risk matched")}</span>
                    <span>{formatScore(item.score)}</span>
                  </span>
                </button>
              ))}
            </div>
            <div className="table-wrap request-desktop-table">
              <table>
                <thead><tr><th>{t("time")}</th><th>ID</th><th>{t("securityMode")}</th><th>{t("stageLabel")}</th><th>{t("risk")}</th><th>{t("scoreLabel")}</th><th>{t("action")}</th><th>{t("statusLabel")}</th></tr></thead>
                <tbody>
                  {list.data?.items.map((item) => (
                    <tr key={item.request_id} className="selectable-row" onClick={() => select(item.request_id)}>
                      <td>{shortTime(item.created_at)}</td>
                      <td><button className="record-button" onClick={(event) => {event.stopPropagation(); select(item.request_id);}}
                        aria-label={w(`查看请求 ${item.request_id} 的详情`, `View request ${item.request_id}`)}>
                        <FileText size={14} /><span className="mono">{item.request_id.slice(0, 12)}</span>
                      </button></td>
                      <td>{value(item.mode)}</td>
                      <td>{value(item.stage)}</td>
                      <td className="truncate" style={{ maxWidth: 170 }}>{item.category ? category(item.category) : "—"}</td>
                      <td className="mono">{formatScore(item.score)}</td>
                      <td>{item.action ? value(item.action) : item.status === "completed" ? value("allowed") : "—"}</td>
                      <td><span className="inline"><StatusDot status={item.status} /> {value(item.status)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!list.data?.items.length && <EmptyState>{t("noMatchingRequests")}</EmptyState>}
          </Panel>
        </div>

        <dialog ref={dialog} className="request-dialog" aria-labelledby="request-dialog-title"
          onCancel={(event) => {event.preventDefault(); select(null);}}
          onClick={(event) => {if (event.target === event.currentTarget) select(null);}}>
          <div className="request-dialog-body">
            <header className="request-dialog-head">
              <h2 id="request-dialog-title">{t("requestDetail")}</h2>
              <button className="icon-button" autoFocus onClick={() => select(null)}
                aria-label={w("关闭详情", "Close request details")}><X size={18}/></button>
            </header>
            {current ? (
              <div className="stack">
                <div className="risk-card">
                  <div className="risk-title"><span>{value(current.status)}</span><span className="risk-score">{formatScore(current.score)}</span></div>
                  <div className="risk-category">{current.category ? category(current.category) : w("没有命中风险规则","No rule matched")}</div>
                  <div className="risk-meta"><span>{value(current.stage)}</span><span>{value(current.action ?? "allowed")}</span><span>{t("firstHit")} {current.first_hit_token ?? "—"}</span></div>
                </div>
                <ProtectionChecks evidence={current.protection}/>
                {current.protection?.reason && <p className="hint">
                  {w("最终原因", "Final reason")} · {current.protection.reason === "output_scoring_disabled"
                    ? w("输出安全评分已关闭", "Output scoring was disabled")
                    : current.protection.reason}
                </p>}
                {current.protection?.guard?.events?.length ? (
                  <section>
                    <h2 style={{ marginBottom: 8 }}>{w("安全评分记录", "Safety scoring trace")}</h2>
                    <div className="event-list">
                      {current.protection.guard.events.slice(-20).map((event, index) => (
                        <div className="event" key={`${event.stage}-${event.token_index}-${index}`}>
                          <StatusDot status={event.action === "terminate" ? "blocked" : event.action ? "review" : "completed"}/>
                          <div className="event-text">
                            <strong>{value(event.stage)}</strong> · {event.guard_model}<br/>
                            <span className="hint">
                              {event.risk_level ?? "—"} · {event.native_category ?? "—"} ·{" "}
                              {event.category ? category(event.category) : "—"} · {formatScore(event.score)} ·{" "}
                              {value(event.action ?? "allowed")} · {event.latency_ms ?? "—"} ms
                            </span>
                          </div>
                          <span className="event-time">t{event.token_index}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}
                <div className="stack">
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("protocol")}</span><span>{current.protocol}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{w("模型","Model")}</span><span>{current.model}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("backend")}</span><span>{current.backend_id}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("policy")}</span><span>{current.policy_id === "playground-unprotected" ? w("无保护", "No protection") : current.policy_id}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("requestId")}</span><span className="mono">{current.request_id}</span></div>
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
                          <div className="event-text"><strong>{value(event.stage)}</strong> · {category(event.category)}<br /><span className="hint">{value(event.action)} · {formatScore(event.score)} · {t("threshold")} {formatScore(event.threshold)}</span>
                            {event.matched_rules && event.matched_rules.length > 1 && <div className="hint">
                              {w("全部命中", "All matches")} · {event.matched_rules.map(rule => `${rule.rule_id} (${value(rule.action)})`).join(", ")}
                            </div>}
                          </div>
                          <span className="event-time">t{event.token_index}</span>
                        </div>
                      ))}
                    </div>
                  ) : <EmptyState>{t("noRiskEventsRequest")}</EmptyState>}
                </div>
                <section className="audit-transcript">
                  <h3>{w("请求输入","Request input")}</h3>
                  <pre>{current.raw_prompt ?? w("这条记录未保存正文。","Content was not captured for this request.")}</pre>
                  <h3>{w("模型输出","Delivered output")}</h3>
                  <pre>{current.raw_response == null ? w("这条记录未保存正文。","Content was not captured for this request.") :
                    current.raw_response || w("本次请求没有发送正文。","No text was delivered.")}</pre>
                </section>
              </div>
            ) : <EmptyState>{detail.isError
              ? w("无法读取这条请求记录。它可能已过期。", "This request could not be loaded. It may have expired.")
              : w("正在读取请求详情…", "Loading request details…")}</EmptyState>}
          </div>
        </dialog>
      </div>
      <Pagination page={page} total={total} size={pageSize} pending={list.isFetching} onChange={setPage} />
    </div>
  );
}
