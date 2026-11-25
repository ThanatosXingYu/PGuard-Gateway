import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";

import { api } from "../api/client";
import type { RequestRecord } from "../api/types";
import { EmptyState, Panel, StatusDot, formatMs, formatScore, shortTime } from "../components/ui";

export function RequestsPage() {
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (action) params.set("action", action);
  const suffix = params.toString() ? "?" + params.toString() : "";
  const list = useQuery({ queryKey: ["requests", search, action], queryFn: () => api.requests(suffix) });
  const detail = useQuery({
    queryKey: ["request", selected],
    queryFn: () => api.requestDetail(selected!),
    enabled: Boolean(selected),
  });
  const current: RequestRecord | undefined = detail.data ?? list.data?.items.find((item) => item.request_id === selected);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Audit trail</span>
          <h1>Requests</h1>
          <p className="page-subtitle">Inspect request outcomes, risk events, token counts and latency without exposing raw content by default.</p>
        </div>
      </header>

      <div className="split">
        <div className="stack">
          <Panel title="Filters">
            <div className="toolbar">
              <div className="field" style={{ flex: 2 }}>
                <label>Request ID</label>
                <div className="inline"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="req_..." /></div>
              </div>
              <div className="field">
                <label>Action</label>
                <select value={action} onChange={(event) => setAction(event.target.value)}>
                  <option value="">All actions</option>
                  <option value="terminate">terminate</option>
                  <option value="review">review</option>
                  <option value="flag">flag</option>
                  <option value="pass">pass</option>
                </select>
              </div>
            </div>
          </Panel>
          {list.isError && <div className="error-box">{list.error.message}</div>}
          <Panel title="Request history" aside={<span>{list.data?.items.length ?? 0} rows</span>}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Time</th><th>ID</th><th>Mode</th><th>Stage</th><th>Risk</th><th>Score</th><th>Action</th><th>Status</th></tr></thead>
                <tbody>
                  {list.data?.items.map((item) => (
                    <tr key={item.request_id} onClick={() => setSelected(item.request_id)} style={{ cursor: "pointer" }}>
                      <td>{shortTime(item.created_at)}</td>
                      <td className="mono">{item.request_id.slice(0, 12)}</td>
                      <td>{item.mode}</td>
                      <td>{item.stage ?? "—"}</td>
                      <td className="truncate" style={{ maxWidth: 170 }}>{item.category ?? "—"}</td>
                      <td className="mono">{formatScore(item.score)}</td>
                      <td>{item.action ?? "allowed"}</td>
                      <td><span className="inline"><StatusDot status={item.status} /> {item.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!list.data?.items.length && <EmptyState>No requests match the current filters.</EmptyState>}
            </div>
          </Panel>
        </div>

        <div className="stack">
          <Panel title="Request detail" aside={current?.request_id ? <span className="mono">{current.request_id.slice(0, 12)}</span> : null}>
            {current ? (
              <div className="stack">
                <div className="risk-card">
                  <div className="risk-title"><span>{current.status}</span><span className="risk-score">{formatScore(current.score)}</span></div>
                  <div className="risk-category">{current.category ?? "No risk category"}</div>
                  <div className="risk-meta"><span>{current.stage ?? "—"}</span><span>{current.action ?? "allowed"}</span><span>first hit {current.first_hit_token ?? "—"}</span></div>
                </div>
                <div className="stack">
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Protocol</span><span>{current.protocol}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Backend</span><span>{current.backend_id}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Policy</span><span>{current.policy_id}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Prompt hash</span><span className="mono">{current.prompt_hash.slice(0, 12)}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Tokens sent</span><span className="mono">{current.sent_tokens} / {current.output_tokens}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">TTFT / TPOT</span><span className="mono">{formatMs(current.ttft_ms)} / {formatMs(current.tpot_ms)}</span></div>
                  <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Total</span><span className="mono">{formatMs(current.total_ms)}</span></div>
                </div>
                <div>
                  <h2 style={{ marginBottom: 8 }}>Risk events</h2>
                  {current.risk_events.length ? (
                    <div className="event-list">
                      {current.risk_events.map((event, index) => (
                        <div className="event" key={index}>
                          <StatusDot status={event.action === "terminate" ? "blocked" : "review"} />
                          <div className="event-text"><strong>{event.stage}</strong> · {event.category}<br /><span className="hint">{event.action} · {formatScore(event.score)} · threshold {formatScore(event.threshold)}</span></div>
                          <span className="event-time">t{event.token_index}</span>
                        </div>
                      ))}
                    </div>
                  ) : <EmptyState>No risk events for this request.</EmptyState>}
                </div>
                <div className="hint">Raw prompt and response are not shown unless explicitly enabled by an administrator debugging configuration.</div>
              </div>
            ) : <EmptyState>Select a request to inspect its lifecycle.</EmptyState>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
