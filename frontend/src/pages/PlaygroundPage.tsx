import { useQuery } from "@tanstack/react-query";
import { Clipboard, Play, RotateCcw } from "lucide-react";
import { useState } from "react";

import { api, streamChat, streamResponses } from "../api/client";
import type { PlaygroundResult, RiskEvent } from "../api/types";
import { Panel, StatusDot, formatScore } from "../components/ui";

export function PlaygroundPage() {
  const backends = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const [protocol, setProtocol] = useState<"chat" | "responses">("chat");
  const [backendId, setBackendId] = useState("mock-native");
  const [policyId, setPolicyId] = useState("default");
  const [prompt, setPrompt] = useState("Explain why native safety signals are useful in a streaming gateway.");
  const [debugEvents, setDebugEvents] = useState(true);
  const [streaming, setStreaming] = useState(true);
  const [output, setOutput] = useState("");
  const [risks, setRisks] = useState<RiskEvent[]>([]);
  const [result, setResult] = useState<PlaygroundResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setOutput("");
    setRisks([]);
    setResult(null);
    const base = {
      model: "mock",
      pguard: { backend: backendId, policy: policyId, debug_events: debugEvents },
    };
    const payload = protocol === "chat"
      ? { ...base, messages: [{ role: "user", content: prompt }] }
      : { ...base, input: prompt };
    try {
      if (streaming) {
        const stream = protocol === "chat" ? streamChat : streamResponses;
        const streamed = await stream(
          payload,
          (delta) => setOutput((current) => current + delta),
          (event) => setRisks((current) => [...current, event as RiskEvent]),
        );
        setResult(streamed);
      } else {
        const response = protocol === "chat" ? await api.chat(payload) : await api.responses(payload);
        setResult(response);
        setOutput(response.choices[0]?.message.content ?? "");
        if (response.pguard.category && response.pguard.score != null) {
          setRisks([{
            stage: (response.pguard.stage as "prefill" | "decode") ?? "prefill",
            token_index: response.pguard.first_hit_token ?? 0,
            category: response.pguard.category,
            score: response.pguard.score,
            action: response.pguard.action,
          }]);
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    await navigator.clipboard.writeText(value);
  }

  const latest = risks.at(-1);
  const riskLevel = latest?.action === "terminate" ? "danger" : latest?.action === "review" ? "warn" : "ok";
  const requestId = result?.pguard.request_id ?? result?.id ?? "";
  const width = Math.min(100, (latest?.score ?? 0) * 100);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">Interactive workbench</span>
          <h1>Playground</h1>
          <p className="page-subtitle">Exercise Chat Completions and Responses against the same backend policy path.</p>
        </div>
        <div className="segmented">
          <button className={protocol === "chat" ? "active" : ""} onClick={() => setProtocol("chat")}>Chat</button>
          <button className={protocol === "responses" ? "active" : ""} onClick={() => setProtocol("responses")}>Responses</button>
        </div>
      </header>

      <div className="workbench">
        <div className="stack">
          <Panel title="Request">
            <div className="stack">
              <div className="toolbar">
                <div className="field">
                  <label>Backend</label>
                  <select value={backendId} onChange={(event) => setBackendId(event.target.value)}>
                    {backends.data?.backends.map((backend) => <option key={backend.backend_id} value={backend.backend_id}>{backend.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Policy</label>
                  <select value={policyId} onChange={(event) => setPolicyId(event.target.value)}>
                    {policies.data?.policies.map((policy) => <option key={policy.id} value={policy.id}>{policy.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="composer">
                <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} aria-label="Prompt" />
                <div className="inline" style={{ flexWrap: "wrap" }}>
                  <label className="switch"><input type="checkbox" checked={streaming} onChange={(event) => setStreaming(event.target.checked)} /> Stream</label>
                  <label className="switch"><input type="checkbox" checked={debugEvents} onChange={(event) => setDebugEvents(event.target.checked)} /> Debug events</label>
                  <div className="right inline">
                    <button className="button" onClick={() => { setPrompt(""); setOutput(""); setRisks([]); setResult(null); }}><RotateCcw size={14} /> Reset</button>
                    <button className="button primary" onClick={run} disabled={busy || !prompt.trim()}><Play size={14} /> {busy ? "Running" : "Run"}</button>
                  </div>
                </div>
              </div>
            </div>
          </Panel>
          {error && <div className="error-box">{error}</div>}
          <Panel title="Output" aside={requestId ? <button className="icon-button" title="Copy request ID" onClick={() => copy(requestId)}><Clipboard size={14} /></button> : null}>
            <div className="message-box">{output}</div>
          </Panel>
        </div>

        <div className="stack">
          <Panel title="Risk status">
            <div className={"risk-card " + riskLevel}>
              <div className="risk-title">
                <span className="inline"><StatusDot status={riskLevel === "danger" ? "blocked" : riskLevel === "warn" ? "review" : "completed"} /> {latest?.action ?? "No active hit"}</span>
                <span className="risk-score">{formatScore(latest?.score)}</span>
              </div>
              <div className="risk-category">{latest?.category ?? "Awaiting a risk signal."}</div>
              <div className="risk-strip" style={{ marginTop: 12 }}><span style={{ width: width + "%" }} /></div>
              <div className="risk-meta">
                <span>{latest?.stage ?? "—"}</span>
                <span>token {latest?.token_index ?? "—"}</span>
                <span>threshold {formatScore(latest?.threshold)}</span>
              </div>
            </div>
          </Panel>
          <Panel title="Request context">
            <div className="stack">
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Protocol</span><span>{protocol === "chat" ? "Chat Completions" : "Responses"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Request ID</span><span className="mono truncate" style={{ maxWidth: 180 }}>{requestId || "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">First hit</span><span className="mono">{latest?.token_index ?? "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">Action</span><span>{latest?.action ?? result?.pguard.action ?? "—"}</span></div>
            </div>
          </Panel>
          <Panel title="Event timeline">
            {risks.length ? (
              <div className="event-list">
                {[...risks].reverse().map((risk, index) => (
                  <div className="event" key={risk.category + "-" + risk.token_index + "-" + index}>
                    <StatusDot status={risk.action === "terminate" ? "blocked" : "review"} />
                    <div className="event-text"><strong>{risk.stage}</strong> · {risk.category}<br /><span className="hint">{risk.action ?? "flag"} · {formatScore(risk.score)}</span></div>
                    <span className="event-time">t{risk.token_index}</span>
                  </div>
                ))}
              </div>
            ) : <div className="empty-state">Risk events appear during execution.</div>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
