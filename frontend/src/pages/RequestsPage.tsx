import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  Copy,
  Download,
  FileText,
  Radio,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type { RequestRecord } from "../api/types";
import { EmptyState, Pagination, Panel, ProtectionChecks, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";
import { useI18n } from "../i18n";
import { useWords } from "../words";

type SavedView = {
  id: string;
  name: string;
  search: string;
  action: string;
  category: string;
  mode: string;
  status: string;
  policy: string;
  dateFrom: string;
  dateTo: string;
  sort: string;
};

const VIEWS_KEY = "pguard.audit.views";

function readSavedViews(): SavedView[] {
  try {
    const value = JSON.parse(localStorage.getItem(VIEWS_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function RequestsPage() {
  const { t, value } = useI18n();
  const { w, category } = useWords();
  const [paramsFromLink, setParamsFromLink] = useSearchParams();
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [mode, setMode] = useState("");
  const [status, setStatus] = useState("");
  const [policy, setPolicy] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState("newest");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [followLive, setFollowLive] = useState(() => localStorage.getItem("pguard.audit.follow") === "1");
  const [savedViews, setSavedViews] = useState<SavedView[]>(readSavedViews);
  const [viewName, setViewName] = useState("");
  const [activeView, setActiveView] = useState("");
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const selected = paramsFromLink.get("id");
  const dialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const queryClient = useQueryClient();
  const [page, setPage] = useState(0);
  const preferences = useQuery({ queryKey: ["preferences"], queryFn: api.preferences });
  const taxonomy = useQuery({ queryKey: ["taxonomy"], queryFn: api.taxonomy });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const pageSize = preferences.data?.request_page_size ?? 20;
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (action) params.set("action", action);
  if (categoryFilter) params.set("category", categoryFilter);
  if (mode) params.set("mode", mode);
  if (status) params.set("status", status);
  if (policy) params.set("policy_id", policy);
  if (dateFrom) params.set("date_from", new Date(`${dateFrom}T00:00:00`).toISOString());
  if (dateTo) params.set("date_to", new Date(`${dateTo}T23:59:59.999`).toISOString());
  params.set("sort", sort);
  params.set("limit", String(pageSize));
  params.set("offset", String(page * pageSize));
  const suffix = params.toString() ? "?" + params.toString() : "";
  const list = useQuery({
    queryKey: ["requests", search, action, categoryFilter, mode, status, policy, dateFrom, dateTo, sort, page, pageSize],
    queryFn: () => api.requests(suffix),
    refetchInterval: followLive ? 4_000 : false,
  });
  const detail = useQuery({
    queryKey: ["request", selected],
    queryFn: () => api.requestDetail(selected!),
    enabled: Boolean(selected),
  });
  const current: RequestRecord | undefined = detail.data ?? list.data?.items.find((item) => item.request_id === selected);
  const total = list.data?.total ?? 0;
  const remove = useMutation({
    mutationFn: api.deleteRequests,
    onSuccess: (_, ids) => {
      setSelectedRows((currentRows) => {
        const next = new Set(currentRows);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      if (selected && ids.includes(selected)) select(null);
      setDeleteIds(null);
      void queryClient.invalidateQueries({ queryKey: ["requests"] });
    },
  });
  const exportRows = useMutation({
    mutationFn: ({format, ids}: {format: "csv" | "json"; ids: string[]}) =>
      api.exportRequests(format, suffix, ids),
    onSuccess: (blob, values) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `pguard-audit-${new Date().toISOString().slice(0, 10)}.${values.format}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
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

  function askDelete(ids: string[]) {
    if (!ids.length) return;
    setDeleteIds(ids);
  }

  function toggleRow(id: string) {
    setSelectedRows((currentRows) => {
      const next = new Set(currentRows);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function togglePage() {
    const ids = list.data?.items.map((item) => item.request_id) ?? [];
    const allSelected = ids.length > 0 && ids.every((id) => selectedRows.has(id));
    setSelectedRows((currentRows) => {
      const next = new Set(currentRows);
      ids.forEach((id) => allSelected ? next.delete(id) : next.add(id));
      return next;
    });
  }

  async function copyId(value: string) {
    await navigator.clipboard.writeText(value);
  }

  function downloadJson(record: RequestRecord) {
    const blob = new Blob([JSON.stringify(record, null, 2)], {type: "application/json"});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${record.request_id}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function currentView(name: string): SavedView {
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      search,
      action,
      category: categoryFilter,
      mode,
      status,
      policy,
      dateFrom,
      dateTo,
      sort,
    };
  }

  function storeViews(views: SavedView[]) {
    setSavedViews(views);
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
  }

  function saveView() {
    const name = viewName.trim();
    if (!name) return;
    const next = [
      currentView(name),
      ...savedViews.filter((view) => view.name.toLowerCase() !== name.toLowerCase()),
    ].slice(0, 20);
    storeViews(next);
    setViewName("");
  }

  function applyView(view: SavedView) {
    setActiveView(view.id);
    setSearch(view.search);
    setAction(view.action);
    setCategoryFilter(view.category);
    setMode(view.mode);
    setStatus(view.status);
    setPolicy(view.policy);
    setDateFrom(view.dateFrom);
    setDateTo(view.dateTo);
    setSort(view.sort);
    setPage(0);
  }

  function removeView() {
    if (!activeView) return;
    storeViews(savedViews.filter((view) => view.id !== activeView));
    setActiveView("");
  }

  function toggleFollow() {
    const next = !followLive;
    setFollowLive(next);
    localStorage.setItem("pguard.audit.follow", next ? "1" : "0");
    if (next) setPage(0);
  }

  useEffect(() => {
    setSelectedRows(new Set());
  }, [search, action, categoryFilter, mode, status, policy, dateFrom, dateTo, sort, page]);

  useEffect(() => {
    if (!activeView) return;
    const view = savedViews.find((item) => item.id === activeView);
    if (!view || view.search !== search || view.action !== action
      || view.category !== categoryFilter || view.mode !== mode || view.status !== status
      || view.policy !== policy || view.dateFrom !== dateFrom
      || view.dateTo !== dateTo || view.sort !== sort) {
      setActiveView("");
    }
  }, [activeView, savedViews, search, action, categoryFilter, mode, status, policy, dateFrom, dateTo, sort]);

  useEffect(() => {
    if (deleteIds) deleteDialog.current?.showModal();
    else deleteDialog.current?.close();
  }, [deleteIds]);

  const categories = [...new Set(
    taxonomy.data?.dimensions.flatMap((dimension) => dimension.categories) ?? [],
  )];
  const filterActive = Boolean(
    search || action || categoryFilter || mode || status || policy || dateFrom || dateTo || sort !== "newest",
  );

  return (
    <div className="page listing-page">
      <header className="page-head">
        <div>
          <h1>{t("requests")}</h1>
          <p className="page-subtitle">{t("requestsSubtitle")}</p>
        </div>
        <span className="audit-immutable-note">
          {w("审计记录不可编辑，删除操作会永久移除记录。", "Audit records are immutable; deletion permanently removes the record.")}
        </span>
      </header>

      <div>
        <div className="stack">
          <Panel title={t("requestHistory")} aside={<span>{list.data?.items.length ?? 0} / {total}</span>}>
            <div className="audit-view-bar">
              <div className="audit-view-picker">
                <Bookmark size={14}/>
                <select aria-label={w("保存的筛选视图", "Saved filter views")} value={activeView}
                  onChange={(event) => {
                    const view = savedViews.find((item) => item.id === event.target.value);
                    if (view) applyView(view);
                    else setActiveView("");
                  }}>
                  <option value="">{w("保存的视图", "Saved views")}</option>
                  {savedViews.map((view) => <option key={view.id} value={view.id}>{view.name}</option>)}
                </select>
                {activeView && <button type="button" className="icon-button" title={w("删除当前视图", "Delete current view")}
                  aria-label={w("删除当前视图", "Delete current view")} onClick={removeView}><Trash2 size={14}/></button>}
              </div>
              <div className="audit-view-save">
                <input value={viewName} maxLength={60} placeholder={w("命名当前筛选", "Name current filters")}
                  onChange={(event) => setViewName(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") saveView(); }} />
                <button type="button" className="button" disabled={!viewName.trim()} onClick={saveView}>
                  <Save size={14}/>{w("保存视图", "Save view")}
                </button>
              </div>
              <button type="button" className={`button audit-follow${followLive ? " active" : ""}`}
                aria-pressed={followLive} onClick={toggleFollow}>
                <Radio size={14}/>{followLive ? w("实时跟随中", "Following live") : w("实时跟随", "Follow live")}
              </button>
              <div className="audit-export-actions">
                <button type="button" className="button" disabled={exportRows.isPending}
                  onClick={() => exportRows.mutate({format: "csv", ids: []})}>
                  <Download size={14}/>CSV
                </button>
                <button type="button" className="button" disabled={exportRows.isPending}
                  onClick={() => exportRows.mutate({format: "json", ids: []})}>
                  <Download size={14}/>JSON
                </button>
              </div>
            </div>
            {exportRows.isError && <div className="error-box" role="alert">
              {w("导出失败，请缩小筛选范围后重试。", "Export failed. Narrow the filters and try again.")}
            </div>}
            <div className="audit-filter-grid request-filters">
              <div className="field audit-search-field">
                <label>{w("搜索", "Search")}</label>
                <div className="search-control"><Search size={15} /><input value={search}
                  onChange={(event) => { setPage(0); setSearch(event.target.value); }}
                  placeholder={w("请求 ID、模型、后端或策略", "Request ID, model, backend or policy")} /></div>
              </div>
              <div className="field">
                <label>{t("action")}</label>
                <select value={action} onChange={(event) => { setPage(0); setAction(event.target.value); }}>
                  <option value="">{t("allActions")}</option>
                  <option value="terminate">{value("terminate")}</option>
                  <option value="replace">{value("replace")}</option>
                  <option value="escalate">{value("escalate")}</option>
                  <option value="review">{value("review")}</option>
                  <option value="flag">{value("flag")}</option>
                  <option value="pass">{value("pass")}</option>
                </select>
              </div>
              <button type="button" className="button audit-more-filters" aria-expanded={showAdvancedFilters}
                onClick={() => setShowAdvancedFilters((current) => !current)}>
                <SlidersHorizontal size={14}/>{w("更多筛选", "More filters")}
              </button>
              <div className={`audit-advanced-filters${showAdvancedFilters ? " expanded" : ""}`}>
              <div className="field">
                <label>{t("risk")}</label>
                <select value={categoryFilter} onChange={(event) => { setPage(0); setCategoryFilter(event.target.value); }}>
                  <option value="">{w("全部风险类别", "All risk categories")}</option>
                  {categories.map((item) => <option value={item} key={item}>{category(item)}</option>)}
                </select>
              </div>
              <div className="field">
                <label>{t("securityMode")}</label>
                <select value={mode} onChange={(event) => { setPage(0); setMode(event.target.value); }}>
                  <option value="">{w("全部模式", "All modes")}</option>
                  {["external_guard", "native_sglang", "hf_local", "mock_native", "proxy"].map((item) =>
                    <option value={item} key={item}>{value(item)}</option>)}
                </select>
              </div>
              <div className="field">
                <label>{t("statusLabel")}</label>
                <select value={status} onChange={(event) => { setPage(0); setStatus(event.target.value); }}>
                  <option value="">{w("全部状态", "All statuses")}</option>
                  {["completed", "blocked", "client_cancelled", "output_limit", "protection_failed", "upstream_timeout", "upstream_disconnected"].map((item) =>
                    <option value={item} key={item}>{value(item)}</option>)}
                </select>
              </div>
              <div className="field">
                <label>{t("policy")}</label>
                <select value={policy} onChange={(event) => { setPage(0); setPolicy(event.target.value); }}>
                  <option value="">{w("全部策略", "All policies")}</option>
                  {policies.data?.policies.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>{w("开始日期", "From date")}</label>
                <input type="date" value={dateFrom} onChange={(event) => { setPage(0); setDateFrom(event.target.value); }} />
              </div>
              <div className="field">
                <label>{w("结束日期", "To date")}</label>
                <input type="date" value={dateTo} onChange={(event) => { setPage(0); setDateTo(event.target.value); }} />
              </div>
              <div className="field">
                <label>{w("排序", "Sort")}</label>
                <select value={sort} onChange={(event) => { setPage(0); setSort(event.target.value); }}>
                  <option value="newest">{w("最新优先", "Newest first")}</option>
                  <option value="oldest">{w("最早优先", "Oldest first")}</option>
                  <option value="latency">{w("延迟最高", "Highest latency")}</option>
                </select>
              </div>
              </div>
              {filterActive && <button className="button audit-clear" onClick={() => {
                setSearch(""); setAction(""); setCategoryFilter(""); setMode("");
                setStatus(""); setPolicy(""); setDateFrom(""); setDateTo(""); setSort("newest"); setPage(0);
              }}>
                <X size={14}/>{w("清除筛选", "Clear filters")}
              </button>}
            </div>
            {selectedRows.size > 0 && <div className="audit-selection-bar">
              <span>{w(`已选择 ${selectedRows.size} 条记录`, `${selectedRows.size} selected`)}</span>
              <button className="button" disabled={exportRows.isPending}
                onClick={() => exportRows.mutate({format: "csv", ids: [...selectedRows]})}>
                <Download size={14}/>{w("导出所选 CSV", "Export selected CSV")}
              </button>
              <button className="button" disabled={exportRows.isPending}
                onClick={() => exportRows.mutate({format: "json", ids: [...selectedRows]})}>
                <Download size={14}/>{w("导出所选 JSON", "Export selected JSON")}
              </button>
              <button className="button danger" onClick={() => askDelete([...selectedRows])}>
                <Trash2 size={14}/>{w("删除所选", "Delete selected")}
              </button>
              <button className="button" onClick={() => setSelectedRows(new Set())}>{w("取消选择", "Clear selection")}</button>
            </div>}
            {list.isError && <div className="error-box" role="alert">
              {w("无法读取请求记录，请重试。", "Request records could not be loaded. Try again.")}
              <button className="button" onClick={() => void list.refetch()}>{w("重试", "Retry")}</button>
            </div>}
            <div className="request-mobile-list">
              {list.data?.items.map((item) => (
                <div className="request-mobile-card" key={item.request_id}>
                  <input type="checkbox" checked={selectedRows.has(item.request_id)}
                    aria-label={w(`选择请求 ${item.request_id}`, `Select request ${item.request_id}`)}
                    onChange={() => toggleRow(item.request_id)} />
                  <button type="button" className="request-mobile-open" onClick={() => select(item.request_id)}>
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
                </div>
              ))}
            </div>
            <div className="table-wrap request-desktop-table">
              <table>
                <thead><tr>
                  <th><input type="checkbox" aria-label={w("选择当前页", "Select current page")}
                    checked={Boolean(list.data?.items.length) && list.data!.items.every((item) => selectedRows.has(item.request_id))}
                    onChange={togglePage} /></th>
                  <th>{t("time")}</th><th>ID</th><th>{t("securityMode")}</th><th>{t("stageLabel")}</th><th>{t("risk")}</th><th>{t("scoreLabel")}</th><th>{t("action")}</th><th>{t("statusLabel")}</th>
                </tr></thead>
                <tbody>
                  {list.data?.items.map((item) => (
                    <tr key={item.request_id} className="selectable-row" onClick={() => select(item.request_id)}>
                      <td onClick={(event) => event.stopPropagation()}>
                        <input type="checkbox" checked={selectedRows.has(item.request_id)}
                          aria-label={w(`选择请求 ${item.request_id}`, `Select request ${item.request_id}`)}
                          onChange={() => toggleRow(item.request_id)} />
                      </td>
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
              <div className="action-line">
                {current && <>
                  <button className="icon-button" title={w("复制请求 ID", "Copy request ID")}
                    aria-label={w("复制请求 ID", "Copy request ID")} onClick={() => void copyId(current.request_id)}>
                    <Copy size={15}/>
                  </button>
                  <button className="icon-button" title={w("导出 JSON", "Export JSON")}
                    aria-label={w("导出 JSON", "Export JSON")} onClick={() => downloadJson(current)}>
                    <Download size={15}/>
                  </button>
                  <button className="icon-button danger-icon" title={w("删除记录", "Delete record")}
                    aria-label={w("删除记录", "Delete record")} onClick={() => askDelete([current.request_id])}>
                    <Trash2 size={15}/>
                  </button>
                </>}
                <button className="icon-button" autoFocus onClick={() => select(null)}
                  aria-label={w("关闭详情", "Close request details")}><X size={18}/></button>
              </div>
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
        <dialog
          ref={deleteDialog}
          className="audit-delete-dialog"
          aria-labelledby="audit-delete-title"
          onCancel={(event) => {event.preventDefault(); setDeleteIds(null);}}
          onClick={(event) => {if (event.target === event.currentTarget) setDeleteIds(null);}}
        >
          <header>
            <span className="key-dialog-mark key-dialog-mark-danger"><Trash2 size={18}/></span>
            <div>
              <h2 id="audit-delete-title">{w("永久删除审计记录", "Permanently delete audit records")}</h2>
              <p>{w(`即将删除 ${deleteIds?.length ?? 0} 条记录，此操作无法撤销。`, `${deleteIds?.length ?? 0} records will be permanently removed.`)}</p>
            </div>
          </header>
          {remove.isError && <div className="error-box" role="alert">{w("删除失败，请重试。", "Delete failed. Try again.")}</div>}
          <footer className="action-line">
            <button className="button" onClick={() => setDeleteIds(null)}>{w("取消", "Cancel")}</button>
            <button className="button danger" disabled={remove.isPending}
              onClick={() => deleteIds && remove.mutate(deleteIds)}>
              <Trash2 size={14}/>{remove.isPending ? w("正在删除…", "Deleting…") : w("确认删除", "Delete permanently")}
            </button>
          </footer>
        </dialog>
      </div>
      <Pagination page={page} total={total} size={pageSize} pending={list.isFetching} onChange={setPage} />
    </div>
  );
}
