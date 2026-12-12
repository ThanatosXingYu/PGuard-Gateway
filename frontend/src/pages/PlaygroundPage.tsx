import { useQuery } from "@tanstack/react-query";
import { Clipboard, Play, RotateCcw, Shuffle, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWords } from "../words";

import { api, ApiError, protocolNames, streamChat, streamMessages, streamResponses, type PlaygroundSample, type Protocol } from "../api/client";
import type { PlaygroundResult, RiskEvent } from "../api/types";
import { EmptyState, Panel, ProtectionChecks, StatusDot, formatScore } from "../components/ui";
import { useI18n } from "../i18n";
import { SampleLibrary, sampleLabel } from "../components/SampleLibrary";

const protectionPolicies = {
  off: "playground-unprotected",
  basic: "default",
  strict: "strict-demo",
} as const;
type Protection = keyof typeof protectionPolicies;

export function PlaygroundPage() {
  const { t, value } = useI18n();
  const {w,name,category} = useWords();
  const [params] = useSearchParams();
  const prefs = useQuery({queryKey:["preferences"],queryFn:api.preferences});
  const backends = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const [backendId, setBackendId] = useState("");
  const [protectionChoice, setProtection] = useState<Protection>();
  const protection = protectionChoice ?? prefs.data?.default_protection ?? "basic";
  const policyId = protectionPolicies[protection];
  const sampleQuery = useQuery({ queryKey: ["playground-samples"], queryFn: api.playgroundSamples });
  const samples = sampleQuery.data?.samples;
  const [draft, setDraft] = useState<string | null>(null);
  const [sample, setSample] = useState<PlaygroundSample | null>();
  const prompt = draft ?? sample?.text ?? "";
  const sampleGroup = prefs.data?.sample_group ?? "all";
  useEffect(() => {
    if (sample !== undefined || !prefs.data) return;
    if (!prefs.data.sample_on_open || draft !== null) {
      setSample(null);
    } else if (samples) {
      const matching = samples.filter(item => sampleGroup === "all" || item.group === sampleGroup);
      setSample(matching[Math.floor(Math.random() * matching.length)] ?? null);
    }
  }, [sample, samples, prefs.data, draft, sampleGroup]);

  function selectSample(selected: PlaygroundSample) {
    setSample(selected);
    setDraft(null);
  }

  function drawSample() {
    const matching = (samples ?? []).filter(item => sampleGroup === "all" || item.group === sampleGroup);
    const alternatives = matching.filter(item => item.id !== sample?.id || item.dataset !== sample.dataset);
    const options = alternatives.length ? alternatives : matching;
    if (options.length) selectSample(options[Math.floor(Math.random() * options.length)]);
  }
  const [debugChoice,setDebugEvents] = useState<boolean|null>(null);
  const debugEvents=debugChoice ?? prefs.data?.debug_events ?? true;
  const [streamChoice, setStreaming] = useState<boolean>();
  const streaming = streamChoice ?? prefs.data?.streaming ?? true;
  const [outputScoringChoice, setOutputScoring] = useState<boolean>();
  const outputScoring = outputScoringChoice ?? prefs.data?.output_scoring ?? false;
  const [output, setOutput] = useState("");
  const [risks, setRisks] = useState<RiskEvent[]>([]);
  const [result, setResult] = useState<PlaygroundResult | null>(null);
  const [lastRun, setLastRun] = useState<{protection: Protection; protocol: Protocol}>();
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string>();
  const selectedBackend = backends.data?.backends.find((backend) => backend.backend_id === backendId);
  const protocol = selectedBackend?.upstream_protocol ?? "chat";
  const guardReady = selectedBackend?.mode !== "external_guard" || selectedBackend.guard_status === "ready";
  const supportsProtection = protection === "off" || (selectedBackend?.mode !== "proxy" && guardReady);
  const policyAvailable = (
    protection === "off" || policies.data?.policies.some(p => p.id === policyId && p.enabled)
  );
  const available = supportsProtection && policyAvailable;
  const levels: Record<Protection, string> = {
    off: w("无保护", "No protection"),
    basic: w("基础保护", "Basic"),
    strict: w("严格保护", "Strict"),
  };
  const protectionDescriptions: Record<Protection, string> = {
    off: w("不执行网关输入或输出规则。", "Gateway input and output rules are skipped."),
    basic: w("适合日常使用，只拦截高风险内容。", "Balanced protection for everyday use."),
    strict: w("使用更低阈值，更容易触发复核或拦截。", "Lower thresholds trigger review or blocking more readily."),
  };

  useEffect(() => {
    if (backends.data) {
      const requested=params.get("backend");
      setBackendId(requested && backends.data.backends.some(b=>b.backend_id===requested) ? requested : backends.data.default_backend);
    }
  }, [params,backends.data?.default_backend,backends.data?.backends.length]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function run() {
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setStopping(false);
    setError(null);
    setFailedId(undefined);
    setOutput("");
    setRisks([]);
    setResult(null);
    setLastRun({protection, protocol});
    const base = {
      model: selectedBackend?.model || backendId,
      pguard: {
        backend: backendId,
        policy: policyId,
        debug_events: debugEvents,
        output_scoring: outputScoring,
      },
    };
    const maxReply = prefs.data?.max_reply_tokens ?? undefined;
    const payload = protocol !== "responses"
      ? { ...base, messages: [{ role: "user", content: prompt }], max_tokens: maxReply ?? (protocol==="anthropic"?1024:undefined) }
      : { ...base, input: prompt, max_output_tokens: maxReply };
    try {
      if (streaming) {
        const stream = protocol === "anthropic" ? streamMessages : protocol === "responses" ? streamResponses : streamChat;
        const streamed = await stream(
          payload,
          (delta) => setOutput((current) => current + delta),
          (event) => setRisks((current) => [...current, event as RiskEvent]),
          controller.signal,
        );
        setResult(streamed);
      } else {
        const response = await (
          protocol === "anthropic" ? api.messages : protocol === "responses" ? api.responses : api.chat
        )(payload, controller.signal);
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
    } catch (issue) {
      if (controller.signal.aborted) {
        setError(w(
          "已停止本次请求。已经收到的回答片段会保留。",
          "Request stopped. Reply fragments already received remain visible.",
        ));
      } else if (issue instanceof ApiError) {
        setFailedId(issue.requestId);
        setError(issue.code === "backend_scoring_unavailable"
          ? w(
              "当前模型无法提供 PGuard 风险评分，不能执行保护策略。请选择「无保护」，或切换到内置 PGuard 评分模型。",
              "This model cannot provide PGuard risk scores, so protection cannot run. Select No protection or use a scoring model.",
            )
          : issue.code === "guard_unavailable" || issue.code === "guard_not_installed" || issue.code === "guard_loading"
          ? w(
              "本地 Qwen3Guard 评分模型尚未就绪。请到「模型管理」安装或启动评分模型。",
              "The local Qwen3Guard scoring model is not ready. Install or start it in Model management.",
            )
          : w(
              "回答未完成。请到「模型管理」检查连接后重试。",
              "The reply did not finish. Check the connection in Model management and try again.",
            ));
      } else {
        setError(w("回答未完成。请稍后重试。", "The reply did not finish. Try again later."));
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
        setStopping(false);
      }
    }
  }

  function stop() {
    if (!busy || !abortRef.current) return;
    setStopping(true);
    abortRef.current.abort();
  }

  async function copy(value: string) {
    await navigator.clipboard.writeText(value);
  }

  const summary = result?.pguard;
  const latest = summary?.category ? { ...summary, token_index: [...risks].reverse().find(r => r.action)?.token_index ?? summary.first_hit_token } : risks.at(-1);
  const firstHit = summary?.first_hit_token ?? risks.find(r => r.action)?.token_index;
  const riskLevel = latest?.action === "terminate" ? "danger" : latest?.action && !["pass","allowed"].includes(latest.action) ? "warn" : "ok";
  const requestId = result?.pguard.request_id ?? failedId ?? "";
  const width = Math.min(100, (latest?.score ?? 0) * 100);
  const outcome = summary?.status === "output_limit"
    ? output
      ? w("已达到答复长度上限。", "The reply reached its output limit.")
      : w(
          "模型在生成正文前用完了答复额度，请到「系统设置」提高答复长度上限后重试。",
          "The model used its output allowance before producing visible text. Increase the reply limit in Settings and try again.",
        )
    : summary?.status === "protection_failed"
    ? w("保护检查失败，网关已停止发送回答。", "Protection could not be verified. Output was stopped.")
    : summary?.action === "terminate"
    ? summary.stage === "prefill"
      ? w("网关在输入阶段拦截，未发送模型回答。", "The gateway blocked the prompt before any model reply was sent.")
      : w("网关在生成阶段中断。已发送的片段仍然可见。", "The gateway interrupted generation. Previously sent text remains visible.")
    : summary?.action === "replace"
      ? w("网关停止继续生成，并发送了规则中的提示。", "The gateway stopped generation and sent the policy message.")
      : summary?.action === "review" || summary?.action === "escalate"
        ? w("网关记录了待复核请求，回答继续发送。", "The gateway marked the request for review and let the reply continue.")
        : summary?.protection?.output_scoring === false
          ? w("输出未检查。输入评分和前置规则已生效，输出阶段评分与规则未执行。", "Output was not checked. Input scoring and pre-model rules ran, but output scoring and rules were skipped.")
        : summary?.protection?.prefill === "checked" && summary.protection.decode === "checked"
          ? w("已检查并放行。", "Checked and allowed.")
          : summary ? w("网关放行。部分或全部内容没有经核验。", "Allowed. Some or all content was unverified.") : null;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t("playground")}</h1>
          <p className="page-subtitle">{t("playgroundSubtitle")}</p>
        </div>
        <SampleLibrary samples={samples ?? []} pending={sampleQuery.isPending} failed={sampleQuery.isError}
          disabled={busy} onSelect={selectSample} onRetry={() => void sampleQuery.refetch()}/>
      </header>

      <div className="workbench">
        <div className="workbench-main">
          <Panel title={t("request")}>
            <div className="stack">
              <div className="toolbar">
                <div className="field">
                  <label htmlFor="work-model">{w("使用模型","Model")} · <Link to="/backends?add">{w("添加模型","Add a model")}</Link></label>
                  <select id="work-model" disabled={busy} value={backendId} onChange={(event) => setBackendId(event.target.value)}>
                    {backends.data?.backends.map((backend) => <option key={backend.backend_id} value={backend.backend_id}>{name(backend.label)}</option>)}
                  </select>
                  {selectedBackend && <small className="hint" data-testid="model-protocol">{w("连接协议", "Connection protocol")} · {protocolNames[protocol]}</small>}
                </div>
              </div>
              <fieldset className="protection-control">
                <legend>{w("保护级别", "Protection level")}</legend>
                <div className="segmented">
                  {(Object.keys(levels) as Protection[]).filter(level => level !== "off" || prefs.data?.production !== true).map(level =>
                    <button key={level} type="button" className={protection === level ? "active" : ""}
                      aria-pressed={protection === level} disabled={busy} onClick={() => setProtection(level)}>
                      {levels[level]}
                    </button>
                  )}
                </div>
                <Link className="back-link" to="/guide#protection-levels">{w("三档有什么区别？", "Compare protection levels")}</Link>
                <p className="hint">{protectionDescriptions[protection]}</p>
              </fieldset>
              {protection !== "off" && selectedBackend?.mode === "proxy" && (
                <p role="alert" className="error-box">
                  {w(
                    "当前模型只负责转发，无法提供 PGuard 风险评分，因此不能执行基础或严格保护。请选择「无保护」，或到「模型管理」切换到内置 PGuard 评分模型。",
                    "This model only relays requests and cannot provide PGuard risk scores, so Basic and Strict protection cannot run. Select No protection or use a PGuard scoring model in Model management.",
                  )}{" "}
                  <Link to="/backends">{w("查看模型管理", "Open Model management")}</Link>
                </p>
              )}
              {protection !== "off" && selectedBackend?.mode === "external_guard" && !guardReady && (
                <p role="alert" className="error-box">
                  {w(
                    "DeepSeek 负责回答，但本地 Qwen3Guard 评分模型尚未就绪，因此基础或严格保护暂不可用。请到「模型管理」安装或启动评分模型。",
                    "DeepSeek generates replies, but the local Qwen3Guard scoring model is not ready. Install or start it in Model management before using Basic or Strict protection.",
                  )}{" "}
                  <Link to="/backends">{w("管理评分模型", "Manage scoring model")}</Link>
                </p>
              )}
              {protection !== "off" && !policyAvailable && !policies.isLoading && (
                <p role="alert" className="error-box">{w("该保护方案不可用。", "This preset is unavailable.")} <Link to="/policies">{w("查看保护策略", "View policies")}</Link></p>
              )}
              <div className="composer">
                <div className="sample-toolbar">
                  <span className="hint" aria-live="polite">{draft === null && sample ? sampleLabel(sample, w) : w("提示词", "Prompt")}</span>
                  <div className="action-line">
                    <button className="button" disabled={busy || !samples?.length} onClick={drawSample}><Shuffle size={14}/>{w("随机样本", "Random sample")}</button>
                  </div>
                </div>
                {sampleQuery.isError && (
                  <p className="hint" role="status">{w("暂无可用测试样本，可以手动输入提示词。", "No test sample is available. Enter a prompt to continue.")}</p>
                )}
                <textarea value={prompt} disabled={busy} onChange={(event) => setDraft(event.target.value)} aria-label={w("提示词", "Prompt")} />
                <div className="inline" style={{ flexWrap: "wrap" }}>
                  <label className="switch"><input type="checkbox" checked={streaming} onChange={(event) => setStreaming(event.target.checked)} /> {t("streaming")}</label>
                  <label className="switch"><input type="checkbox" checked={debugEvents} onChange={(event) => setDebugEvents(event.target.checked)} /> {t("debugEvents")}</label>
                  <label className="switch">
                    <input type="checkbox" checked={outputScoring} onChange={(event) => setOutputScoring(event.target.checked)} />
                    {w("输出安全评分", "Output scoring")}
                  </label>
                  <div className="right inline">
                    <button className="button" disabled={busy} onClick={() => { setDraft(""); setOutput(""); setRisks([]); setResult(null); setError(null); setFailedId(undefined); setLastRun(undefined); }}><RotateCcw size={14} /> {t("reset")}</button>
                    <button className="button primary" onClick={run} disabled={busy || !selectedBackend || !available || !prompt.trim()}><Play size={14} /> {busy ? w("正在等待回答…","Waiting for reply…") : t("run")}</button>
                    {busy && <button type="button" className="button danger" onClick={stop} disabled={stopping}>
                      <Square size={13} fill="currentColor" />
                      {stopping ? w("正在停止…", "Stopping…") : w("停止", "Stop")}
                    </button>}
                  </div>
                </div>
              </div>
            </div>
          </Panel>
          {error && <div className="error-box" role="alert">{error}</div>}
          {!outputScoring && protection !== "off" && (
            <p className="hint">
              {w(
                "输出未检查：本次仅执行输入评分和前置拦截。",
                "Output is unchecked: this run only performs input scoring and pre-model blocking.",
              )}
            </p>
          )}
          <Panel title={t("output")} aside={requestId ? <button className="icon-button" title={t("copyRequestId")} onClick={() => copy(requestId)}><Clipboard size={14} /></button> : null}>
            {outcome && <p aria-live="polite" className={`reply-outcome ${["blocked", "protection_failed"].includes(summary?.status ?? "") ? "blocked" : ""}`} role="status">{outcome}</p>}
            {summary && <ProtectionChecks evidence={summary.protection}/>}
            {(output || !outcome) && <div className="message-box" data-empty={w("回答将在这里显示","The reply will appear here")}>{output}</div>}
            {summary?.action === "terminate" && summary.message && <p className="hint">{w("规则提示", "Policy message")} · {summary.message}</p>}
            {requestId && <Link className="back-link" to={"/requests?id="+encodeURIComponent(requestId)}>{w("查看本次请求记录","View this request in audit")}</Link>}
          </Panel>
        </div>

        <div className="workbench-inspector">
          <Panel title={t("riskStatus")}>
            {!lastRun ? <EmptyState>{w("运行一次请求后，这里会显示处置动作、风险类别和分数。", "Run a request to see the action, risk category and score here.")}</EmptyState> : (
              <div className={"risk-card " + riskLevel}>
                <div className="risk-title">
                  <span className="inline"><StatusDot status={riskLevel === "danger" ? "blocked" : riskLevel === "warn" ? "review" : "completed"} /> {lastRun?.protection === "off" ? levels.off : latest?.action ? value(latest.action) : t("noHit")}</span>
                  <span className="risk-score">{formatScore(latest?.score)}</span>
                </div>
                <div className="risk-category">{latest?.category ? category(latest.category) : t("awaitingSignal")}</div>
                <div className={"risk-strip " + riskLevel} style={{ marginTop: 12 }}><span style={{ width: width + "%" }} /></div>
                <div className="risk-meta">
                  <span>{value(latest?.stage)}</span>
                  <span>{t("token")} {latest?.token_index ?? "—"}</span>
                  <span>{t("threshold")} {formatScore(latest?.threshold)}</span>
                </div>
              </div>
            )}
          </Panel>
          <Panel title={t("requestDetail")}>
            {!lastRun ? <EmptyState>{w("请求模型、保护级别和执行结果会显示在这里。", "The model, protection level and outcome will appear here.")}</EmptyState> : <div className="stack">
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("protocol")}</span><span>{protocolNames[lastRun?.protocol ?? protocol]}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{w("本次保护级别", "Run protection level")}</span><span>{lastRun ? levels[lastRun.protection] : "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("requestId")}</span><span className="mono truncate" style={{ maxWidth: 180 }}>{requestId || "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("firstHit")}</span><span className="mono">{firstHit ?? "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{w("已发送片段", "Released text chunks")}</span><span className="mono">{summary?.sent_tokens ?? "—"}</span></div>
              <div className="inline" style={{ justifyContent: "space-between" }}><span className="muted">{t("action")}</span><span>{value(latest?.action ?? result?.pguard.action)}</span></div>
            </div>}
          </Panel>
          <Panel title={t("timeline")}>
            {risks.length ? (
              <div className="event-list">
                {[...risks].reverse().map((risk, index) => (
                  <div className="event" key={risk.category + "-" + risk.token_index + "-" + index}>
                    <StatusDot status={risk.action === "terminate" ? "blocked" : risk.action ? "review" : "muted"} />
                    <div className="event-text"><strong>{value(risk.stage)}</strong> · {category(risk.category)}<br/><span className="hint">{risk.action ? value(risk.action) : w("已评分，未命中规则","Scored, no rule matched")} · {formatScore(risk.score)}</span></div>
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
