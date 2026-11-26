import { useQuery } from "@tanstack/react-query";
import { Clipboard, Play, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";

import { api, streamChat, streamResponses } from "../api/client";
import type { PlaygroundResult, RiskEvent } from "../api/types";
import { Panel, StatusDot, formatScore } from "../components/ui";
import { useI18n } from "../i18n";

export function PlaygroundPage() {
  const { t, value } = useI18n();
  const backends = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const [protocol, setProtocol] = useState<"chat" | "responses">("chat");
  const [backendId, setBackendId] = useState("");
  const [policyId, setPolicyId] = useState("default");
  const [prompt, setPrompt] = useState("Explain why native safety signals are useful in a streaming gateway.");
  const [debugEvents, setDebugEvents] = useState(true);
  const [streaming, setStreaming] = useState(true);
  const [output, setOutput] = useState("");
  const [risks, setRisks] = useState<RiskEvent[]>([]);
  const [result, setResult] = useState<PlaygroundResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedBackend = backends.data?.backends.find((backend) => backend.backend_id === backendId);

  useEffect(() => {
    if (!backendId && backends.data) setBackendId(backends.data.default_backend);
  }, [backendId, backends.data]);

  async function run() {
    setBusy(true);
    setError(null);
    setOutput("");
    setRisks([]);
    setResult(null);
    const base = {
      model: selectedBackend?.model || backendId,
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
          <span className="eyebrow">{t("runtimeWorkbench")}</span>
          <h1>{t("playground")}</h1>
          <p className="page-subtitle">{t("playgroundSubtitle")}</p>
        </div>
        <div className="segmented">
          <button className={protocol === "chat" ? "active" : ""} onClick={() => setProtocol("chat")}>Chat</button>
          <button className={protocol === "responses" ? "active" : ""} onClick={() => setProtocol("responses")}>{t("responses")}</button>
        </div>
      </header>

      <div className="workbench">
        <div className="stack">
          <Panel title={t("request")}>
            <div className="stack">
              <div className="toolbar">
                <div className="field">
                  <label>{t("backend")}</label>
                  <select value={backendId} onChange={(event) => setBackendId(event.target.value)}>
                    {backends.data?.backends.map((backend) => <option key={backend.backend_id} value={backend.backend_id}>{backend.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>{t("policy")}</label>
                  <select value={policyId} onChange={(event) => setPolicyId(event.target.value)}>
                    {policies.data?.policies.map((policy) => <option key={policy.id} value={policy.id}>{policy.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="composer">
                <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} aria-label="Prompt" />
                <div className="inline" style={{ flexWrap: "wrap" }}>
                  <label className="switch"><input type="checkbox" checked={streaming} onChange={(event) => setStreaming(event.target.checked)} /> {t("streaming")}</label>
                  <label className="switch"><input type="checkbox" checked={debugEvents} onChange={(event) => setDebugEvents(event.target.checked)} /> {t("debugEvents")}</label>
                  <div className="right inline">
                    <button className="button" onClick={() => { setPrompt(""); setOutput(""); setRisks([]); setResult(null); }}><RotateCcw size={14} /> {t("reset")}</button>
                    <button className="button primary" onClick={run} disabled={busy || !prompt.trim()}><Play size={14} /> {busy ? t("loggingIn") : t("run")}</button>
                  </div>
                </div>
              </div>
            </div>
          </Panel>
          {error && <div className="error-box">{error}</div>}
          <Panel title={t("output")} aside={requestId ? <button className="icon-button" title={t("copyRequestId")} onClick={() => copy(requestId)}><Clipboard size={14} /></button> : null}>
            <div className="message-box">{output}</div>
          </Panel>
        </div>

        <div className="stack">
          <Panel title={t("riskStatus")}>
            <div className={"risk-card " + riskLevel}>
              <div className="risk-title">
                <span className="inline"><StatusDot status={riskLevel === "danger" ? "blocked" : riskLevel === "warn" ? "review" : "completed"} /> {latest?.action ? value(latest.action) : t("noHit")}</span>
                <span className="risk-score">{formatScore(latest?.score)}</span>
              </div>
              <div className="risk-category">{latest?.category ?? t("awaitingSignal")}</div>
              <div className="risk-strip" style={{ marginTop: 12 }}><span style={{ width: width + "%" }} /></div>
              <div className="risk-meta">
                <span>{latest?.stage ?? "—"}</span>
                <span>{t("token")} {latest?.token_index ?? "—"}</span>
                <span>{t("threshold")} {formatScore(latest?.threshold)}</span>
              </div>
            </div>
          </Panel>
          <Panel title={t("requestDetail")}>
            <div className="stack">
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("protocol")}</span><span>{protocol === "chat" ? t("chatCompletions") : t("responses")}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("requestId")}</span><span className="mono truncate" style={{ maxWidth: 180 }}>{requestId || "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("firstHit")}</span><span className="mono">{latest?.token_index ?? "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("action")}</span><span>{value(latest?.action ?? result?.pguard.action)}</span></div>
            </div>
          </Panel>
          <Panel title={t("timeline")}>
            {risks.length ? (
              <div className="event-list">
                {[...risks].reverse().map((risk, index) => (
                  <div className="event" key={risk.category + "-" + risk.token_index + "-" + index}>
                    <StatusDot status={risk.action === "terminate" ? "blocked" : "review"} />
                    <div className="event-text"><strong>{value(risk.stage)}</strong> · {risk.category}<br /><span className="hint">{value(risk.action ?? "flag")} · {formatScore(risk.score)}</span></div>
                    <span className="event-time">t{risk.token_index}</span>
                  </div>
                ))}
              </div>
            ) : <div className="empty-state">{t("noEvents")}</div>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
