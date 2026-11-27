import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Save, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, type Preferences } from "../api/client";
import type { BackendHealth } from "../api/types";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { useWords } from "../words";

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
    request_page_size: initial.request_page_size,
    max_reply_tokens: initial.max_reply_tokens,
  });
  const query = useQueryClient();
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
  const changed = (Object.keys(draft) as (keyof Preferences)[]).some(key => draft[key] !== initial[key]);
  return (
    <form className="surface form-flow settings-form" onSubmit={submit}>
      <fieldset disabled={save.isPending}>
        <legend>{w("模型与接口", "Models and API")}</legend>
        <label>
          {w("默认使用哪个模型", "Default model")}
          <select value={draft.default_backend} onChange={(e) => update({ default_backend: e.target.value })}>
            {models.map((m) => (
              <option key={m.backend_id} value={m.backend_id}>
                {name(m.label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {w("工作台默认接口", "Default Playground interface")}
          <select
            value={draft.protocol}
            onChange={(e) => update({ protocol: e.target.value as Preferences["protocol"] })}
          >
            <option value="chat">Chat Completions</option>
            <option value="responses">Responses</option>
          </select>
        </label>
      </fieldset>
      <fieldset disabled={save.isPending}>
        <legend>{w("试用工作台", "Playground")}</legend>
        <div className="settings-fields">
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
              <option value="privacy">{w("隐私边界", "Privacy boundaries")}</option>
            </select>
          </label>
        </div>
        <label className="inline-check">
          <input type="checkbox" checked={draft.streaming} onChange={(e) => update({streaming: e.target.checked})} />
          {w("逐段显示回复", "Stream replies by default")}
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={draft.sample_on_open} onChange={(e) => update({sample_on_open: e.target.checked})} />
          {w("打开工作台时填入随机样本", "Prefill a random sample on open")}
        </label>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={draft.debug_events}
            onChange={(e) => update({ debug_events: e.target.checked })}
          />
          {w("工作台默认显示风险事件", "Show risk events by default in the Playground")}
        </label>
      </fieldset>
      <fieldset disabled={save.isPending}>
        <legend>{w("请求审计", "Request audit")}</legend>
        <div className="settings-fields">
          <label>
            {w("请求记录保留天数", "Days to keep request history")}
            <input required type="number" min={1} max={3650} value={draft.retain_days || ""}
              onChange={(e) => update({retain_days: Number(e.target.value)})} />
          </label>
          <label>
            {w("审计列表每页条数", "Audit rows per page")}
            <select value={draft.request_page_size} onChange={(e) => update({request_page_size: Number(e.target.value) as Preferences["request_page_size"]})}>
              {[10, 20, 50].map(size => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>
        <small>{w("下一次写入审计记录时清理超期记录。", "Expired records are removed on the next audit write.")}</small>
      </fieldset>
      <footer className="form-actions">
        <span role="status">
          {save.isSuccess
            ? w("已保存到网关", "Saved to gateway")
            : save.isError
              ? w("无法保存，请检查模型和设置范围。", "Could not save. Check the model and setting ranges.")
              : ""}
        </span>
        <button className="button primary" disabled={save.isPending || !changed}>
          <Save size={15} />
          {w("保存设置", "Save settings")}
        </button>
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
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const issue = useMutation({
    mutationFn: api.issueApplication,
    gcTime: 0,
    onSuccess: () => {
      setLabel("");
      setCopied(false);
      setCopyFailed(false);
      void query.invalidateQueries({queryKey: ["applications"]});
    },
  });
  const revoke = useMutation({
    mutationFn: api.revokeApplication,
    onSuccess: (_, id) => {
      setConfirm(undefined);
      if (issue.data?.id === id) issue.reset();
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

  return <section className="surface form-flow" id="application-keys">
    <h2>{w("应用密钥", "Application keys")}</h2>
    <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      issue.mutate({name: label.trim(), backend_id: model, policy_id: policy});
    }}>
      <div className="settings-fields">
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
      </div>
      <div className="action-line">
        <button className="button" disabled={issue.isPending || !label.trim() || !model || !policy}>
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
    {list.data?.applications.map(item => <div className="settings-key-row" key={item.id}>
      <div><strong>{item.name}</strong><div className="hint">{item.model_id || item.backend_id} · {item.policy_id}</div></div>
      {confirm === item.id ? <div className="action-line">
        <button className="button" disabled={revoke.isPending} onClick={() => revoke.mutate(item.id)}>{w("确认撤销", "Confirm revoke")}</button>
        <button className="button" onClick={() => setConfirm(undefined)}>{w("取消", "Cancel")}</button>
      </div> : <button className="button" onClick={() => setConfirm(item.id)}><Trash2 size={14}/>{w("撤销", "Revoke")}</button>}
    </div>)}
  </section>;
}

export function SettingsPage() {
  const { w } = useWords();
  const { language, setLanguage } = useI18n();
  const { username } = useAuth();
  const prefs = useQuery({ queryKey: ["preferences"], queryFn: api.preferences });
  const models = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  return (
    <div className="page narrow">
      <h1>{w("系统设置", "Settings")}</h1>
      {prefs.data && models.data ? (
        <Defaults initial={prefs.data} models={models.data.backends} gatewayMax={prefs.data.gateway_max_reply_tokens ?? 2048} />
      ) : (
        <p role="status">
          {prefs.isError || models.isError
            ? w("无法读取设置", "Unable to load settings")
            : w("正在读取设置…", "Loading settings…")}
        </p>
      )}
      {prefs.data && models.data && <ApplicationKeys models={models.data.backends} production={prefs.data.production} />}
      <section className="surface form-flow">
        <h2>{w("账户与显示", "Account and display")}</h2>
        <p>
          {w("当前账户", "Signed in as")} · {username}
        </p>
        <label>
          {w("界面语言", "Interface language")}
          <select value={language} onChange={(e) => setLanguage(e.target.value as "en" | "zh")}>
            <option value="zh">简体中文</option>
            <option value="en">English</option>
          </select>
        </label>
        <Link to="/policies">{w("管理当前使用的保护策略", "Manage active protection policy")}</Link>
      </section>
    </div>
  );
}
