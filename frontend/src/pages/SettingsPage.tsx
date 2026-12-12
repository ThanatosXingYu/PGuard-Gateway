import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Cpu,
  History,
  KeyRound,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, type ApplicationScope, type Preferences } from "../api/client";
import type { BackendHealth } from "../api/types";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { useWords } from "../words";
import { Skeleton } from "../components/ui";

function SectionHeading({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <>
      <legend className="settings-sr-only">{title}</legend>
      <div className="settings-section-title">
        <span className="settings-section-icon"><Icon size={18} /></span>
        <span>
          <b>{title}</b>
          <small>{description}</small>
        </span>
      </div>
    </>
  );
}

function Defaults({ initial, models, gatewayMax }: { initial: Preferences; models: BackendHealth[]; gatewayMax: number }) {
  const { w, name } = useWords();
  const [draft, setDraft] = useState<Preferences>({
    default_backend: initial.default_backend,
    retain_days: initial.retain_days,
    protocol: initial.protocol,
    debug_events: initial.debug_events,
    streaming: initial.streaming,
    default_protection: initial.default_protection,
    sample_on_open: initial.sample_on_open,
    sample_group: initial.sample_group,
    output_scoring: initial.output_scoring,
    request_page_size: initial.request_page_size,
    max_reply_tokens: initial.max_reply_tokens,
    capture_content:initial.capture_content, relay_timeout:initial.relay_timeout,
    relay_rpm:initial.relay_rpm,first_output_timeout:initial.first_output_timeout,
    connect_retries:initial.connect_retries, empty_retries:initial.empty_retries, stream_retries:initial.stream_retries,
    retry_ms:initial.retry_ms, pool_enabled:initial.pool_enabled, pinned_fallback:initial.pinned_fallback,
    breaker_threshold:initial.breaker_threshold,cooldown_seconds:initial.cooldown_seconds,
    fallback_attempts:initial.fallback_attempts,
    request_retries:initial.request_retries, request_retry_ms:initial.request_retry_ms,
    connect_delay_ms:initial.connect_delay_ms, empty_delay_ms:initial.empty_delay_ms, stream_delay_ms:initial.stream_delay_ms,
  });
  const query = useQueryClient();
  const pool = useQuery({queryKey:["model-pool"],queryFn:api.modelPool, enabled:draft.pool_enabled,
    refetchInterval:draft.pool_enabled ? 5000 : false});
  const recover = useMutation({mutationFn:api.recoverModel,onSuccess:()=>query.invalidateQueries({queryKey:["model-pool"]})});
  const save = useMutation({
    mutationFn: api.savePreferences,
    onSuccess: async () => {
      await Promise.all(
        ["preferences", "backends", "overview"].map((key) => query.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  function update(patch: Partial<Preferences>) {
    save.reset();
    setDraft({ ...draft, ...patch });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(draft);
  }
  const changedCount = (Object.keys(draft) as (keyof Preferences)[])
    .filter((key) => draft[key] !== initial[key]).length;
  const reset = () => {
    setDraft(initial);
    save.reset();
  };
  return (
    <form className="settings-form" onSubmit={submit}>
      <fieldset id="settings-models" className="settings-section" disabled={save.isPending}>
        <SectionHeading
          icon={Cpu}
          title={w("默认模型", "Model defaults")}
          description={w("选择工作台和普通请求默认使用的回复模型。", "Choose the reply model used by the Playground and ordinary requests.")}
        />
        <div className="settings-field-grid">
          <label>
            {w("默认使用哪个模型", "Default model")}
            <select value={draft.default_backend} onChange={(e) => update({ default_backend: e.target.value })}>
              {models.map((model) => (
                <option key={model.backend_id} value={model.backend_id}>{name(model.label)}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="settings-note">
          {w(
            "这里只决定默认选择。连接地址、密钥和评分能力请在模型管理中维护。",
            "This only controls the default selection. Manage endpoints, keys and scoring capabilities in Model management.",
          )}
          <Link to="/backends">{w("前往模型管理", "Open model management")}</Link>
        </p>
      </fieldset>

      <fieldset id="settings-playground" className="settings-section" disabled={save.isPending}>
        <SectionHeading
          icon={MessageSquareText}
          title={w("工作台默认值", "Playground defaults")}
          description={w("控制新请求的保护级别、回复长度和默认显示方式。", "Control protection level, reply length and default display behavior.")}
        />
        <div className="settings-field-grid">
          <label>
            {w("默认保护级别", "Default protection level")}
            <select value={draft.default_protection} onChange={(e) => update({default_protection: e.target.value as Preferences["default_protection"]})}>
              <option value="basic">{w("基础保护", "Basic")}</option>
              <option value="strict">{w("严格保护", "Strict")}</option>
            </select>
          </label>
          <label>
            {w("答复长度上限（Token）", "Maximum reply length (tokens)")}
            <input type="number" min={16} max={gatewayMax} placeholder={String(gatewayMax)}
              value={draft.max_reply_tokens ?? ""}
              onChange={(e) => update({max_reply_tokens: e.target.value ? Number(e.target.value) : null})} />
          </label>
          <label>
            {w("随机样本范围", "Random sample pool")}
            <select value={draft.sample_group} onChange={(e) => update({sample_group: e.target.value as Preferences["sample_group"]})}>
              <option value="all">{w("全部样本", "All samples")}</option>
              <option value="normal">{w("正常对照", "Benign controls")}</option>
              <option value="comparison">{w("真实越狱三分类", "Verified jailbreak classes")}</option>
              <option value="privacy">{w("隐私边界", "Privacy boundaries")}</option>
            </select>
          </label>
        </div>
        <div className="settings-toggle-grid">
          <label className="settings-toggle">
            <input type="checkbox" checked={draft.streaming} onChange={(e) => update({streaming: e.target.checked})} />
            <span>
              <b>{w("逐段显示回复", "Stream replies")}</b>
              <small>{w("模型生成时立即显示新增内容。", "Show new text as the model generates it.")}</small>
            </span>
          </label>
          <label className="settings-toggle">
            <input type="checkbox" checked={draft.output_scoring} onChange={(e) => update({output_scoring: e.target.checked})} />
            <span>
              <b>{w("默认检查模型输出", "Score model output")}</b>
              <small>{w("关闭后仍检查输入，但输出阶段标记为未检查。", "Input is still scored when disabled; output remains marked as unchecked.")}</small>
            </span>
          </label>
          <label className="settings-toggle">
            <input type="checkbox" checked={draft.sample_on_open} onChange={(e) => update({sample_on_open: e.target.checked})} />
            <span>
              <b>{w("自动填入随机样本", "Prefill a sample")}</b>
              <small>{w("打开工作台时自动选择一条测试样本。", "Choose a test sample automatically when the Playground opens.")}</small>
            </span>
          </label>
          <label className="settings-toggle">
            <input type="checkbox" checked={draft.debug_events} onChange={(e) => update({ debug_events: e.target.checked })} />
            <span>
              <b>{w("显示风险事件", "Show risk events")}</b>
              <small>{w("在工作台中展开输入与输出评分事件。", "Expand input and output scoring events in the Playground.")}</small>
            </span>
          </label>
        </div>
      </fieldset>

      <fieldset id="settings-audit" className="settings-section" disabled={save.isPending}>
        <SectionHeading
          icon={History}
          title={w("请求审计", "Request audit")}
          description={w("决定保存哪些请求内容，以及记录保留多长时间。", "Choose what request content is stored and how long records are retained.")}
        />
        <label className="settings-toggle">
          <input type="checkbox" checked={draft.capture_content} onChange={(e) => update({capture_content: e.target.checked})} />
          <span>
            <b>{w("保存请求输入与实际输出", "Keep request input and delivered output")}</b>
            <small>{w("开启后可查看原始内容；关闭时只保留哈希和审计字段。", "When enabled, raw content is visible. When disabled, only hashes and audit metadata remain.")}</small>
          </span>
        </label>
        <div className="settings-field-grid">
          <label>
            {w("请求记录保留天数", "Days to keep request history")}
            <input required type="number" min={1} max={3650} value={draft.retain_days || ""}
              onChange={(e) => update({retain_days: Number(e.target.value)})} />
          </label>
          <label>
            {w("审计列表每页条数", "Audit rows per page")}
            <select value={draft.request_page_size} onChange={(e) => update({request_page_size: Number(e.target.value) as Preferences["request_page_size"]})}>
              {[10, 20, 50].map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>
        <p className="settings-note">{w("超期记录会在下一次写入审计记录时清理。", "Expired records are removed on the next audit write.")}</p>
      </fieldset>

      <fieldset id="settings-relay" className="settings-section" disabled={save.isPending}>
        <SectionHeading
          icon={RefreshCw}
          title={w("中转与故障恢复", "Relay and recovery")}
          description={w("设置超时、限流和备用模型行为。普通使用通常无需修改高级参数。", "Configure timeouts, rate limits and fallback behavior. Most users do not need the advanced values.")}
        />
        <div className="settings-field-grid">
          <label>{w("请求总时限（秒）", "Total request timeout (s)")}<input type="number" min="1" max="3600"
            placeholder={w("部署默认值", "Deployment default")} value={draft.relay_timeout ?? ""}
            onChange={(e) => update({relay_timeout: e.target.value ? Number(e.target.value) : null})} /></label>
          <label>{w("每分钟请求上限（0 为不限）", "Requests per minute (0 = unlimited)")}<input type="number" min={0} max={600000}
            value={draft.relay_rpm} onChange={(e) => update({relay_rpm: Number(e.target.value)})} /></label>
          <label>{w("首段输出时限（秒）", "First output timeout (s)")}<input type="number" min={0} max={3600}
            value={draft.first_output_timeout} onChange={(e) => update({first_output_timeout: Number(e.target.value)})} /></label>
        </div>
        <label className="settings-toggle">
          <input type="checkbox" checked={draft.pool_enabled} onChange={(e) => update({pool_enabled: e.target.checked})} />
          <span>
            <b>{w("故障时使用备用模型池", "Use the fallback model pool")}</b>
            <small>{w("当前模型连接失败时，按照优先级尝试其他模型。", "Try other models by priority when the selected connection fails.")}</small>
          </span>
        </label>
        <details className="settings-advanced">
          <summary>{w("高级重试与恢复参数", "Advanced retry and recovery settings")}</summary>
          <div className="settings-field-grid">
            {([
              ["connect_retries", w("连接重试次数", "Connection retries"), 0, 5],
              ["empty_retries", w("空回复重试次数", "Empty reply retries"), 0, 5],
              ["stream_retries", w("首段前断流重试次数", "Pre-output retries"), 0, 5],
              ["retry_ms", w("重试间隔（毫秒）", "Retry delay (ms)"), 0, 60000],
              ["breaker_threshold", w("失败多少次后冷却", "Failures before cooldown"), 1, 50],
              ["cooldown_seconds", w("冷却时间（秒）", "Cooldown (s)"), 1, 3600],
              ["fallback_attempts", w("最多切换模型次数", "Maximum fallback attempts"), 0, 8],
              ["request_retries", w("整次请求重试次数", "Whole-request retries"), 0, 3],
              ["request_retry_ms", w("整次请求重试间隔（毫秒）", "Whole-request retry delay (ms)"), 0, 60000],
            ] as const).map(([key, label, min, max]) => (
              <label key={key}>{label}<input type="number" required min={min} max={max}
                value={draft[key]} onChange={(e) => update({[key]: Number(e.target.value)})} /></label>
            ))}
            {([
              ["connect_delay_ms", w("连接失败重试间隔（毫秒）", "Connect retry delay (ms)")],
              ["empty_delay_ms", w("空回复重试间隔（毫秒）", "Empty reply retry delay (ms)")],
              ["stream_delay_ms", w("首段前断流重试间隔（毫秒）", "Pre-output retry delay (ms)")],
            ] as const).map(([key, label]) => (
              <label key={key}>{label}<input type="number" min={0} max={60000} placeholder={String(draft.retry_ms)}
                value={draft[key] ?? ""} onChange={(e) => update({[key]: e.target.value === "" ? null : Number(e.target.value)})} /></label>
            ))}
          </div>
          <label className="settings-toggle">
            <input type="checkbox" checked={draft.pinned_fallback} disabled={!draft.pool_enabled}
              onChange={(e) => update({pinned_fallback: e.target.checked})} />
            <span>
              <b>{w("手动指定的模型也允许切换", "Allow fallback for explicitly selected models")}</b>
              <small>{w("关闭时，工作台中手动选择的模型不会自动切换。", "When disabled, a model chosen explicitly in the Playground is never switched automatically.")}</small>
            </span>
          </label>
        </details>
        {draft.pool_enabled && <div className="settings-pool">
          <div className="settings-subhead">
            <h3>{w("备用模型顺序", "Fallback order")}</h3>
            <small>{w("失败次数或冷却状态会在这里更新。", "Failure counts and cooldown state appear here.")}</small>
          </div>
          {pool.isPending && <p className="settings-note">{w("正在读取模型池…", "Loading the model pool…")}</p>}
          {pool.data?.members.map((item) => <div key={item.id} className="settings-key-row">
            <div><strong>{item.model}</strong><small>{item.excluded ? w("已排除", "Excluded") : item.default ? w("默认模型", "Default model") : `${w("优先级", "Priority")} ${item.priority}`}
              {item.cooldown_seconds > 0 ? ` · ${w("冷却", "Cooldown")} ${item.cooldown_seconds}s` : item.failures > 0 ? ` · ${w("连续失败", "Failures")} ${item.failures}` : ""}</small></div>
            {(item.failures > 0 || item.cooldown_seconds > 0) && <button type="button" className="button" onClick={() => recover.mutate(item.id)} disabled={recover.isPending}>{w("立即恢复", "Recover now")}</button>}
          </div>)}
          {pool.data?.members.length === 0 && <small>{w("请先在模型管理添加连接。", "Add a model connection first.")}</small>}
          {(pool.isError || recover.isError) && <p role="alert" className="error-box">{w("模型池操作失败。", "Pool operation failed.")}</p>}
        </div>}
      </fieldset>

      <footer className="settings-savebar">
        <span role="status" aria-live="polite">
          {save.isSuccess
            ? w("已保存到网关", "Saved to gateway")
            : save.isError
              ? w("无法保存，请检查模型和设置范围。", "Could not save. Check the model and setting ranges.")
              : changedCount
                ? w(`有 ${changedCount} 项未保存`, `${changedCount} unsaved changes`)
                : w("所有设置均已保存", "All settings are saved")}
        </span>
        <div className="action-line">
          <button type="button" className="button" disabled={!changedCount || save.isPending} onClick={reset}>
            <RotateCcw size={15}/>{w("放弃更改", "Discard changes")}
          </button>
          <button className="button primary" disabled={save.isPending || !changedCount}>
            {save.isPending ? <RefreshCw className="spin" size={15}/> : <Save size={15} />}
            {w("保存设置", "Save settings")}
          </button>
        </div>
      </footer>
    </form>
  );
}

function ApplicationKeys({ models, production }: { models: BackendHealth[]; production: boolean }) {
  const { w, name } = useWords();
  const query = useQueryClient();
  const list = useQuery({ queryKey: ["applications"], queryFn: api.applications });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const [label, setLabel] = useState("");
  const [model, setModel] = useState("");
  const [policy, setPolicy] = useState("");
  const [scopes, setScopes] = useState<ApplicationScope[]>(["chat", "responses", "messages"]);
  const [expiryDays, setExpiryDays] = useState(90);
  const [requestsPerMinute, setRequestsPerMinute] = useState(60);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; reason: string }>();
  const issue = useMutation({
    mutationFn: api.issueApplication,
    gcTime: 0,
    onSuccess: () => {
      setLabel("");
      setScopes(["chat", "responses", "messages"]);
      setExpiryDays(90);
      setRequestsPerMinute(60);
      setCopied(false);
      setCopyFailed(false);
      void query.invalidateQueries({queryKey: ["applications"]});
    },
  });
  const revoke = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api.revokeApplication(id, reason),
    onSuccess: (_, variables) => {
      setConfirm(undefined);
      if (issue.data?.id === variables.id) issue.reset();
      void query.invalidateQueries({queryKey: ["applications"]});
    },
  });
  async function copySecret(key: string) {
    try {
      await navigator.clipboard.writeText(key);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  }

  function toggleScope(scope: ApplicationScope) {
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope]);
  }

  function dateLabel(value?: string | null) {
    return value ? new Date(value).toLocaleString() : "—";
  }

  return <section className="settings-section" id="application-keys">
    <div className="settings-section-heading">
      <span className="settings-section-icon"><KeyRound size={18}/></span>
      <span>
        <h2>{w("应用接入密钥", "Application access keys")}</h2>
        <p>{w("为外部应用绑定固定模型和保护策略，密钥只在签发时显示一次。", "Bind an external application to a fixed model and policy. A new key is shown only once.")}</p>
      </span>
    </div>
    <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      issue.mutate({
        name: label.trim(),
        backend_id: model,
        policy_id: policy,
        scopes,
        expires_at: expiryDays > 0
          ? new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000).toISOString()
          : null,
        requests_per_minute: requestsPerMinute,
      });
    }}>
      <div className="settings-field-grid">
        <label>{w("应用名称", "Application name")}
          <input required maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label>{w("绑定模型", "Bound model")}
          <select required value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">{w("选择模型", "Choose a model")}</option>
            {models.filter(item => item.mode !== "proxy" && (!production || item.mode !== "mock_native")).map(item =>
              <option value={item.backend_id} key={item.backend_id}>{name(item.label)}</option>
            )}
          </select>
        </label>
        <label>{w("绑定策略", "Bound policy")}
          <select required value={policy} onChange={(e) => setPolicy(e.target.value)}>
            <option value="">{w("选择策略", "Choose a policy")}</option>
            {policies.data?.policies.filter(item => item.enabled && item.rule_count > 0).map(item =>
              <option value={item.id} key={item.id}>{name(item.name)}</option>
            )}
          </select>
        </label>
        <label>{w("有效期", "Expiration")}
          <select value={expiryDays} onChange={(event) => setExpiryDays(Number(event.target.value))}>
            <option value={7}>{w("7 天", "7 days")}</option>
            <option value={30}>{w("30 天", "30 days")}</option>
            <option value={90}>{w("90 天", "90 days")}</option>
            <option value={365}>{w("1 年", "1 year")}</option>
            <option value={0}>{w("永不过期", "Never expires")}</option>
          </select>
        </label>
        <label>{w("每分钟调用上限（0 为不限）", "Requests per minute (0 = unlimited)")}
          <input type="number" min={0} max={600000} value={requestsPerMinute}
            onChange={(event) => setRequestsPerMinute(Number(event.target.value))} />
        </label>
      </div>
      <fieldset className="scope-fieldset">
        <legend>{w("允许调用的协议", "Allowed protocols")}</legend>
        {([
          ["chat", "Chat Completions"],
          ["responses", "Responses"],
          ["messages", "Anthropic Messages"],
        ] as const).map(([scope, name]) => (
          <label className="inline-check" key={scope}>
            <input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)} />
            {name}
          </label>
        ))}
      </fieldset>
      <div className="action-line">
        <button className="button" disabled={issue.isPending || !label.trim() || !model || !policy || !scopes.length}>
          <KeyRound size={15}/>{w("签发密钥", "Issue key")}
        </button>
      </div>
    </form>
    {issue.data && <div className="stack issued-key">
      <label>{w("本次签发的密钥（仅显示一次）", "New key (shown once)")}
        <input readOnly value={issue.data.key} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <div className="action-line">
        <button className="button" onClick={() => void copySecret(issue.data.key)}>{copied ? <Check size={14}/> : <Copy size={14}/>}
          {copied ? w("已复制", "Copied") : w("复制密钥", "Copy key")}
        </button>
        <button className="button" onClick={() => issue.reset()}>{w("隐藏密钥", "Hide key")}</button>
        {copyFailed && <span role="status">{w("请选中密钥手动复制。", "Select the key to copy it manually.")}</span>}
      </div>
    </div>}
    {list.isError || policies.isError || issue.isError || revoke.isError ? (
      <p role="alert" className="error-box">{issue.error instanceof ApiError && issue.error.code === "invalid_binding"
        ? w("请选择提供评分的模型和启用的策略。", "Choose a scoring backend and an enabled policy.")
        : w("应用密钥操作失败。", "Application key operation failed.")}</p>
    ) : null}
    {list.isPending && <p role="status">{w("正在加载应用密钥…", "Loading application keys…")}</p>}
    {list.data?.applications.length === 0 && <p className="hint">{w("暂无应用密钥", "No application keys")}</p>}
    {list.data?.applications.map(item => <div className={`settings-key-row key-${item.status}`} key={item.id}>
      <div className="key-identity">
        <div className="inline">
          <strong>{item.name}</strong>
          <span className={`key-status key-status-${item.status}`}>
            {item.status === "active" ? w("有效", "Active") : item.status === "expired" ? w("已过期", "Expired") : w("已撤销", "Revoked")}
          </span>
          {item.status === "active" && item.expires_at
            && new Date(item.expires_at).getTime() - Date.now() <= 7 * 24 * 60 * 60 * 1000
            && <span className="key-status key-status-expiring">{w("即将过期", "Expiring soon")}</span>}
        </div>
        <div className="hint">{item.model_id || item.backend_id} · {item.policy_id} · {item.scopes.join(", ")}</div>
        <div className="key-lifecycle">
          <span>{w("过期", "Expires")}: {dateLabel(item.expires_at)}</span>
          <span>{w("最后使用", "Last used")}: {dateLabel(item.last_used_at)}</span>
          <span>{w("每分钟", "Per minute")}: {item.requests_per_minute || w("不限", "Unlimited")}</span>
        </div>
        {item.revoke_reason && <small className="bad-text">{w("撤销原因", "Revoke reason")}: {item.revoke_reason}</small>}
      </div>
      {item.status === "active" && (confirm?.id === item.id ? <div className="key-revoke-form">
        <label>{w("撤销原因", "Revoke reason")}
          <input value={confirm.reason} onChange={(event) => setConfirm({ ...confirm, reason: event.target.value })} />
        </label>
        <div className="action-line">
          <button className="button danger" disabled={revoke.isPending || !confirm.reason.trim()}
            onClick={() => revoke.mutate(confirm)}>{w("确认撤销", "Confirm revoke")}</button>
          <button className="button" onClick={() => setConfirm(undefined)}>{w("取消", "Cancel")}</button>
        </div>
      </div> : <button className="button" onClick={() => setConfirm({ id: item.id, reason: "Scheduled rotation" })}>
        <Trash2 size={14}/>{w("撤销", "Revoke")}
      </button>)}
    </div>)}
  </section>;
}

export function SettingsPage() {
  const { w, name } = useWords();
  const { language, setLanguage } = useI18n();
  const { username } = useAuth();
  const prefs = useQuery({ queryKey: ["preferences"], queryFn: api.preferences });
  const models = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const defaultModel = models.data?.backends.find((item) => item.backend_id === prefs.data?.default_backend);
  const sections = [
    { id: "settings-models", label: w("默认模型", "Models"), icon: Cpu },
    { id: "settings-playground", label: w("工作台", "Playground"), icon: MessageSquareText },
    { id: "settings-audit", label: w("请求审计", "Audit"), icon: History },
    { id: "settings-relay", label: w("故障恢复", "Recovery"), icon: RefreshCw },
    { id: "application-keys", label: w("应用密钥", "Keys"), icon: KeyRound },
    { id: "settings-account", label: w("账户与显示", "Account"), icon: UserRound },
  ];
  return (
    <div className="page settings-page">
      <header className="page-head settings-page-head">
        <div>
          <h1>{w("系统设置", "Settings")}</h1>
          <p className="page-subtitle">{w(
            "集中管理默认模型、保护行为、审计保留、故障恢复和应用接入。",
            "Manage model defaults, protection behavior, audit retention, recovery and application access.",
          )}</p>
        </div>
      </header>
      <div className="settings-workspace">
        <aside className="settings-nav-wrap">
          <nav className="settings-nav" aria-label={w("设置目录", "Settings sections")}>
            {sections.map(({ id, label, icon: Icon }) => (
              <a href={`#${id}`} key={id}>
                <span className="settings-nav-icon"><Icon size={17}/></span>
                <span>{label}</span>
              </a>
            ))}
          </nav>
          <div className="settings-nav-summary">
            <span>{w("当前配置", "Current setup")}</span>
            <div>
              <small>{w("默认模型", "Default model")}</small>
              <strong>{defaultModel ? name(defaultModel.label) : "—"}</strong>
            </div>
            <div>
              <small>{w("输出评分", "Output scoring")}</small>
              <strong>{prefs.data ? prefs.data.output_scoring ? w("默认开启", "Enabled") : w("默认关闭", "Disabled") : "—"}</strong>
            </div>
          </div>
        </aside>
        <div className="settings-content">
          {prefs.data && models.data ? (
            <Defaults initial={prefs.data} models={models.data.backends} gatewayMax={prefs.data.gateway_max_reply_tokens ?? 16384} />
          ) : (
            prefs.isError || models.isError
              ? <div className="error-box" role="alert">
                {w("无法读取设置，请刷新后重试。", "Settings could not be loaded. Refresh and try again.")}
                <button className="button" onClick={() => { void prefs.refetch(); void models.refetch(); }}>
                  {w("重新加载", "Reload")}
                </button>
              </div>
              : <Skeleton panel lines={8}/>
          )}
          {prefs.data && models.data && <ApplicationKeys models={models.data.backends} production={prefs.data.production} />}
          <section className="settings-section" id="settings-account">
            <div className="settings-section-heading">
              <span className="settings-section-icon"><UserRound size={18}/></span>
              <span>
                <h2>{w("账户与显示", "Account and display")}</h2>
                <p>{w("查看当前登录账户并切换界面语言。", "Review the signed-in account and choose the interface language.")}</p>
              </span>
            </div>
            <div className="settings-account-grid">
              <div className="settings-account-value">
                <small>{w("当前账户", "Signed in as")}</small>
                <strong>{username}</strong>
              </div>
              <label>
                {w("界面语言", "Interface language")}
                <select value={language} onChange={(e) => setLanguage(e.target.value as "en" | "zh")}>
                  <option value="zh">简体中文</option>
                  <option value="en">English</option>
                </select>
              </label>
            </div>
            <Link className="button" to="/policies">{w("管理当前使用的保护策略", "Manage active protection policy")}</Link>
          </section>
        </div>
      </div>
    </div>
  );
}
