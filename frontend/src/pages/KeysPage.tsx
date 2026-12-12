import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Clock3,
  Copy,
  Gauge,
  KeyRound,
  Pencil,
  Plus,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import {
  api,
  ApiError,
  type ApplicationKey,
  type ApplicationScope,
} from "../api/client";
import type { BackendHealth, PolicySummary } from "../api/types";
import { EmptyState, Skeleton } from "../components/ui";
import { useWords } from "../words";

type KeyFilter = "all" | "active" | "expired" | "revoked";
type EditorState = { mode: "create" } | { mode: "edit"; key: ApplicationKey } | null;

function formatDate(value?: string | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

function expiryDays(value?: string | null) {
  if (!value) return 0;
  const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86_400_000);
  if (days <= 7) return 7;
  if (days <= 30) return 30;
  if (days <= 90) return 90;
  return 365;
}

function KeyEditorDialog({
  state,
  models,
  policies,
  production,
  onClose,
  onCreated,
  onUpdated,
}: {
  state: Exclude<EditorState, null>;
  models: BackendHealth[];
  policies: PolicySummary[];
  production: boolean;
  onClose: () => void;
  onCreated: (key: ApplicationKey & { key: string }) => void;
  onUpdated: (key: ApplicationKey) => void;
}) {
  const { w, name } = useWords();
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const editing = state.mode === "edit" ? state.key : undefined;
  const [label, setLabel] = useState(editing?.name ?? "");
  const [model, setModel] = useState(editing?.backend_id ?? "");
  const [policy, setPolicy] = useState(editing?.policy_id ?? "");
  const [scopes, setScopes] = useState<ApplicationScope[]>(
    editing?.scopes ?? ["chat", "responses", "messages"],
  );
  const [days, setDays] = useState(editing ? expiryDays(editing.expires_at) : 90);
  const [perMinute, setPerMinute] = useState(editing?.requests_per_minute ?? 0);
  const [error, setError] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const create = useMutation({
    mutationFn: () => api.issueApplication({
      name: label.trim(),
      backend_id: model || null,
      policy_id: policy,
      scopes,
      expires_at: days > 0
        ? new Date(Date.now() + days * 86_400_000).toISOString()
        : null,
      requests_per_minute: perMinute,
    }),
    onSuccess: (key) => {
      void queryClient.invalidateQueries({ queryKey: ["applications"] });
      onCreated(key);
    },
    onError: (issue) => setError(
      issue instanceof ApiError
        ? issue.message
        : w("无法创建密钥，请检查模型和策略。", "Could not create the key. Check the model and policy."),
    ),
  });

  const update = useMutation({
    mutationFn: () => api.updateApplication(editing!.id, {
      name: label.trim(),
      scopes,
      expires_at: days > 0
        ? new Date(Date.now() + days * 86_400_000).toISOString()
        : null,
      requests_per_minute: perMinute,
    }),
    onSuccess: (key) => {
      void queryClient.invalidateQueries({ queryKey: ["applications"] });
      onUpdated(key);
    },
    onError: (issue) => setError(
      issue instanceof ApiError
        ? issue.message
        : w("无法保存密钥设置。", "Could not save the key settings."),
    ),
  });

  function toggleScope(scope: ApplicationScope) {
    setScopes((current) => current.includes(scope)
      ? current.filter((item) => item !== scope)
      : [...current, scope]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (editing) update.mutate();
    else create.mutate();
  }

  const pending = create.isPending || update.isPending;
  const eligibleModels = models.filter((item) =>
    item.mode !== "proxy" && (!production || item.mode !== "mock_native"));
  const enabledPolicies = policies.filter((item) => item.enabled && item.rule_count > 0);

  return (
    <dialog
      ref={dialog}
      className="key-dialog"
      aria-labelledby="key-editor-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <header className="key-dialog-head">
        <div>
          <span className="key-dialog-mark"><KeyRound size={18}/></span>
          <div>
            <h2 id="key-editor-title">{editing ? w("编辑密钥设置", "Edit key settings") : w("创建应用密钥", "Create application key")}</h2>
            <p>{editing
              ? w("模型和策略绑定保持不变，只修改生命周期与权限。", "The model and policy binding remain fixed; update lifecycle and permissions only.")
              : w("选择固定模型，或允许该密钥调用所有已配置模型。策略与访问边界保持可审计。", "Bind one model or allow the key to call every configured model, with an auditable policy and access boundary.")}</p>
          </div>
        </div>
        <button className="icon-button" aria-label={w("关闭", "Close")} onClick={onClose}><X size={18}/></button>
      </header>
      <form className="key-dialog-form" onSubmit={submit}>
        <div className="settings-field-grid">
          <label>{w("密钥名称", "Key name")}
            <input required maxLength={100} value={label} onChange={(event) => setLabel(event.target.value)}
              placeholder={w("例如：客服机器人", "For example: support bot")} />
          </label>
          <label>{w("每分钟限额（0 为不限）", "Requests per minute (0 = unlimited)")}
            <input type="number" min={0} max={600000} value={perMinute}
              onChange={(event) => setPerMinute(Number(event.target.value))} />
          </label>
          <label>{w("绑定模型", "Bound model")}
            <select disabled={Boolean(editing)} value={model} onChange={(event) => setModel(event.target.value)}>
              <option value="">{w("所有模型（不限制）", "All models (unrestricted)")}</option>
              {eligibleModels.map((item) => <option value={item.backend_id} key={item.backend_id}>{name(item.label)}</option>)}
            </select>
          </label>
          <label>{w("绑定策略", "Bound policy")}
            <select required disabled={Boolean(editing)} value={policy} onChange={(event) => setPolicy(event.target.value)}>
              <option value="">{w("选择策略", "Choose a policy")}</option>
              {enabledPolicies.map((item) => <option value={item.id} key={item.id}>{name(item.name)}</option>)}
            </select>
          </label>
          <label>{w("有效期", "Expiration")}
            <select value={days} onChange={(event) => setDays(Number(event.target.value))}>
              <option value={7}>{w("7 天", "7 days")}</option>
              <option value={30}>{w("30 天", "30 days")}</option>
              <option value={90}>{w("90 天", "90 days")}</option>
              <option value={365}>{w("1 年", "1 year")}</option>
              <option value={0}>{w("永不过期", "Never expires")}</option>
            </select>
          </label>
        </div>
        <fieldset className="scope-fieldset">
          <legend>{w("允许调用的协议", "Allowed protocols")}</legend>
          {([
            ["chat", "Chat Completions"],
            ["responses", "Responses"],
            ["messages", "Anthropic Messages"],
          ] as const).map(([scope, scopeName]) => (
            <label className="inline-check" key={scope}>
              <input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)} />
              {scopeName}
            </label>
          ))}
        </fieldset>
        {error && <div className="error-box" role="alert">{error}</div>}
        <footer className="key-dialog-actions">
          <button type="button" className="button" onClick={onClose}>{w("取消", "Cancel")}</button>
          <button className="button primary" disabled={pending || !label.trim() || !scopes.length || (!editing && !policy)}>
            {pending ? w("正在保存…", "Saving…") : editing ? w("保存设置", "Save settings") : w("创建密钥", "Create key")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function SecretDialog({ value, onClose }: { value: (ApplicationKey & { key: string }) | null; onClose: () => void }) {
  const { w } = useWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (value) {
      setCopied(false);
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [value]);
  async function copy() {
    if (!value) return;
    await navigator.clipboard.writeText(value.key);
    setCopied(true);
  }
  return (
    <dialog ref={dialog} className="key-dialog key-secret-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="key-dialog-head">
        <div>
          <span className="key-dialog-mark key-dialog-mark-success"><ShieldCheck size={18}/></span>
          <div><h2>{value?.rotated_from ? w("新密钥已生成", "Replacement key created") : w("密钥已创建", "Key created")}</h2><p>{w("完整密钥只显示这一次。", "The complete key is shown only once.")}</p></div>
        </div>
        <button className="icon-button" aria-label={w("关闭", "Close")} onClick={onClose}><X size={18}/></button>
      </header>
      <div className="key-secret-value">
        <code>{value?.key}</code>
        <button className="button" onClick={() => void copy()}>{copied ? <Check size={15}/> : <Copy size={15}/>}{copied ? w("已复制", "Copied") : w("复制", "Copy")}</button>
      </div>
      <p className="key-secret-warning">{w("关闭后无法再次查看。如遗失，请创建新密钥并撤销旧密钥。", "It cannot be viewed again after closing. Create a replacement and revoke the old key if it is lost.")}</p>
      <footer className="key-dialog-actions"><button className="button primary" onClick={onClose}>{w("完成", "Done")}</button></footer>
    </dialog>
  );
}

function RevokeDialog({
  target,
  onClose,
  onRevoked,
}: {
  target: ApplicationKey | null;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const { w } = useWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("Scheduled rotation");
  useEffect(() => {
    if (target) {
      setReason("Scheduled rotation");
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [target]);
  const revoke = useMutation({
    mutationFn: () => api.revokeApplication(target!.id, reason),
    onSuccess: onRevoked,
  });
  return (
    <dialog ref={dialog} className="key-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="key-dialog-head">
        <div>
          <span className="key-dialog-mark key-dialog-mark-danger"><Trash2 size={18}/></span>
          <div><h2>{w("撤销密钥", "Revoke key")}</h2><p>{target?.name}</p></div>
        </div>
        <button className="icon-button" aria-label={w("关闭", "Close")} onClick={onClose}><X size={18}/></button>
      </header>
      <div className="stack">
        <label>{w("撤销原因", "Revoke reason")}
          <input required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        <p className="key-secret-warning">{w("撤销后所有使用该密钥的请求会立即被拒绝。", "All requests using this key will be rejected immediately.")}</p>
      </div>
      <footer className="key-dialog-actions">
        <button className="button" onClick={onClose}>{w("取消", "Cancel")}</button>
        <button className="button danger" disabled={revoke.isPending || !reason.trim()} onClick={() => revoke.mutate()}>
          <Trash2 size={14}/>{revoke.isPending ? w("正在撤销…", "Revoking…") : w("确认撤销", "Confirm revoke")}
        </button>
      </footer>
    </dialog>
  );
}

function RotateDialog({
  target,
  onClose,
  onRotated,
}: {
  target: ApplicationKey | null;
  onClose: () => void;
  onRotated: (key: ApplicationKey & {key: string}) => void;
}) {
  const { w } = useWords();
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("Scheduled rotation");
  useEffect(() => {
    if (target) {
      setReason("Scheduled rotation");
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [target]);
  const rotate = useMutation({
    mutationFn: () => api.rotateApplication(target!.id, reason),
    onSuccess: (key) => {
      void queryClient.invalidateQueries({queryKey: ["applications"]});
      onRotated(key);
    },
  });
  return (
    <dialog ref={dialog} className="key-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="key-dialog-head">
        <div>
          <span className="key-dialog-mark"><RotateCw size={18}/></span>
          <div><h2>{w("轮换密钥", "Rotate key")}</h2><p>{target?.name}</p></div>
        </div>
        <button className="icon-button" aria-label={w("关闭", "Close")} onClick={onClose}><X size={18}/></button>
      </header>
      <div className="stack">
        <p>{w("系统会保留原密钥的模型、策略、协议和限额，立即撤销旧密钥并生成一条新密钥。", "The model, policy, scopes and limits are copied. The old key is revoked immediately and a new key is issued.")}</p>
        <label>{w("轮换原因", "Rotation reason")}
          <input required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        {rotate.isError && <div className="error-box" role="alert">{rotate.error.message}</div>}
      </div>
      <footer className="key-dialog-actions">
        <button className="button" onClick={onClose}>{w("取消", "Cancel")}</button>
        <button className="button primary" disabled={rotate.isPending || !reason.trim()} onClick={() => rotate.mutate()}>
          <RotateCw size={14}/>{rotate.isPending ? w("正在轮换…", "Rotating…") : w("确认轮换", "Rotate key")}
        </button>
      </footer>
    </dialog>
  );
}

export function KeysPage() {
  const { w, name } = useWords();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<KeyFilter>("all");
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditorState>(null);
  const [secret, setSecret] = useState<(ApplicationKey & { key: string }) | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApplicationKey | null>(null);
  const [rotateTarget, setRotateTarget] = useState<ApplicationKey | null>(null);
  const [copiedUrl, setCopiedUrl] = useState("");
  const prefs = useQuery({ queryKey: ["preferences"], queryFn: api.preferences });
  const models = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const applications = useQuery({ queryKey: ["applications"], queryFn: api.applications });
  const origin = import.meta.env.VITE_API_BASE?.replace(/\/$/, "") || window.location.origin;
  const endpoints = [
    { id: "openai", label: "OpenAI Base URL", value: `${origin}/v1`, note: "Chat Completions / Responses" },
    { id: "anthropic", label: "Anthropic Base URL", value: origin, note: "Anthropic SDK will append /v1/messages" },
  ];
  const keys = applications.data?.applications ?? [];
  const counts = {
    active: keys.filter((item) => item.status === "active").length,
    expiring: keys.filter((item) => item.status === "active" && item.expires_at
      && new Date(item.expires_at).getTime() - Date.now() <= 7 * 86_400_000).length,
    revoked: keys.filter((item) => item.status === "revoked").length,
  };
  const visibleKeys = useMemo(() => keys.filter((item) => {
    if (filter !== "all" && item.status !== filter) return false;
    const haystack = `${item.name} ${item.id} ${item.model_id ?? ""} ${item.backend_id ?? "all models"} ${item.policy_id}`.toLowerCase();
    return !query.trim() || haystack.includes(query.trim().toLowerCase());
  }), [keys, filter, query]);

  async function copy(value: string, id: string) {
    await navigator.clipboard.writeText(value);
    setCopiedUrl(id);
    window.setTimeout(() => setCopiedUrl(""), 1500);
  }

  function refreshKeys() {
    void queryClient.invalidateQueries({ queryKey: ["applications"] });
    setRevokeTarget(null);
  }

  return (
    <div className="page keys-page">
      <header className="page-head">
        <div>
          <h1>{w("密钥管理", "API keys")}</h1>
          <p className="page-subtitle">{w(
            "创建可独立撤销、限制协议和调用额度的应用密钥。",
            "Create application keys with independent access scopes, quotas and revocation controls.",
          )}</p>
        </div>
        <button className="button primary" onClick={() => setEditor({ mode: "create" })} disabled={!models.data || !policies.data || !prefs.data}>
          <Plus size={16}/>{w("创建密钥", "Create key")}
        </button>
      </header>

      <section className="endpoint-panel" aria-label={w("接入地址", "Gateway endpoints")}>
        <div className="endpoint-panel-head">
          <div><span className="section-icon"><Gauge size={18}/></span><div><h2>{w("网关接入地址", "Gateway endpoints")}</h2><p>{w("将密钥作为 Bearer Token 或 x-api-key 发送。", "Send the key as a Bearer token or x-api-key.")}</p></div></div>
          <Link className="back-link" to="/guide#connect">{w("查看接入教程", "View connection guide")}</Link>
        </div>
        <div className="endpoint-grid">
          {endpoints.map((endpoint) => (
            <div className="endpoint-card" key={endpoint.id}>
              <span><small>{endpoint.label}</small><strong className="mono">{endpoint.value}</strong><em>{endpoint.note}</em></span>
              <button className="icon-button" title={w("复制地址", "Copy URL")} aria-label={w("复制地址", "Copy URL")}
                onClick={() => void copy(endpoint.value, endpoint.id)}>
                {copiedUrl === endpoint.id ? <Check size={16}/> : <Copy size={16}/>}
              </button>
            </div>
          ))}
        </div>
      </section>

      <div className="key-metrics">
        <div><KeyRound size={17}/><span>{w("有效密钥", "Active keys")}</span><strong>{counts.active}</strong></div>
        <div><Clock3 size={17}/><span>{w("7 天内到期", "Expiring in 7 days")}</span><strong>{counts.expiring}</strong></div>
        <div><ShieldCheck size={17}/><span>{w("已撤销", "Revoked")}</span><strong>{counts.revoked}</strong></div>
      </div>

      <section className="keys-list-section">
        <div className="keys-toolbar">
          <div className="segmented">
            {([
              ["all", w("全部", "All")],
              ["active", w("有效", "Active")],
              ["expired", w("已过期", "Expired")],
              ["revoked", w("已撤销", "Revoked")],
            ] as const).map(([value, text]) => (
              <button key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{text}</button>
            ))}
          </div>
          <div className="search-control key-search">
            <Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)}
              placeholder={w("搜索名称、ID、模型或策略", "Search name, ID, model or policy")} />
          </div>
        </div>
        {applications.isPending && <Skeleton panel lines={6}/>}
        {applications.isError && <div className="error-box" role="alert">
          {w("无法读取密钥列表。", "Could not load application keys.")}
          <button className="button" onClick={() => void applications.refetch()}>{w("重试", "Retry")}</button>
        </div>}
        {!applications.isPending && !applications.isError && visibleKeys.length === 0 && (
          <EmptyState>{keys.length ? w("没有符合筛选条件的密钥。", "No keys match these filters.") : w("还没有应用密钥。创建后即可接入 OpenAI 或 Anthropic SDK。", "No application keys yet. Create one to connect an OpenAI or Anthropic SDK.")}</EmptyState>
        )}
        <div className="keys-list">
          {visibleKeys.map((item) => {
            const expiresSoon = item.status === "active" && item.expires_at
              && new Date(item.expires_at).getTime() - Date.now() <= 7 * 86_400_000;
            return <article className={`key-card key-card-${item.status}`} key={item.id}>
              <div className="key-card-main">
                <div className="key-card-title">
                  <span className="key-avatar"><KeyRound size={17}/></span>
                  <div><h2>{item.name}</h2><code>{item.id}</code></div>
                  <span className={`key-status key-status-${item.status}`}>
                    {item.status === "active" ? w("有效", "Active") : item.status === "expired" ? w("已过期", "Expired") : w("已撤销", "Revoked")}
                  </span>
                  {expiresSoon && <span className="key-status key-status-expiring">{w("即将过期", "Expiring soon")}</span>}
                </div>
                <div className="key-binding">
                  <span><small>{w("模型", "Model")}</small><strong>{item.backend_id ? name(item.model_id || item.backend_id) : w("所有模型", "All models")}</strong></span>
                  <span><small>{w("策略", "Policy")}</small><strong>{name(item.policy_id)}</strong></span>
                  <span><small>{w("协议", "Protocols")}</small><strong>{item.scopes.join(" · ")}</strong></span>
                  <span><small>{w("每分钟限额", "Per-minute limit")}</small><strong>{item.requests_per_minute || w("不限", "Unlimited")}</strong></span>
                </div>
                <div className="key-lifecycle">
                  <span><small>{w("创建", "Created")}</small>{formatDate(item.created_at)}</span>
                  <span><small>{w("最后使用", "Last used")}</small>{formatDate(item.last_used_at)}</span>
                  <span><small>{w("到期", "Expires")}</small>{formatDate(item.expires_at)}</span>
                </div>
                <div className="key-usage">
                  <span><small>{w("累计调用", "Total calls")}</small><strong>{item.total_requests}</strong></span>
                  <span><small>{w("今日调用", "Calls today")}</small><strong>{item.requests_today}</strong></span>
                  <span><small>{w("鉴权拒绝率", "Auth rejection rate")}</small><strong>{(item.failure_rate * 100).toFixed(1)}%</strong></span>
                  <span><small>{w("最近使用 IP", "Last used IP")}</small><strong className="mono">{item.last_ip || "—"}</strong></span>
                </div>
                {item.revoke_reason && <p className="key-revoke-reason">{w("撤销原因", "Revoke reason")}: {item.revoke_reason}</p>}
              </div>
              <div className="key-card-actions">
                {item.status !== "revoked" && <button className="button" onClick={() => setEditor({ mode: "edit", key: item })}>
                  <Pencil size={14}/>{w("编辑", "Edit")}
                </button>}
                <button className="icon-button" title={w("复制密钥 ID", "Copy key ID")} aria-label={w("复制密钥 ID", "Copy key ID")}
                  onClick={() => void copy(item.id, item.id)}>
                  {copiedUrl === item.id ? <Check size={15}/> : <Copy size={15}/>}
                </button>
                {item.status === "active" && <button className="icon-button danger-icon" title={w("撤销", "Revoke")} aria-label={w("撤销", "Revoke")}
                  onClick={() => setRevokeTarget(item)}><Trash2 size={15}/></button>}
                {item.status === "active" && <button className="icon-button" title={w("轮换密钥", "Rotate key")} aria-label={w("轮换密钥", "Rotate key")}
                  onClick={() => setRotateTarget(item)}><RotateCw size={15}/></button>}
              </div>
            </article>;
          })}
        </div>
      </section>

      {editor && models.data && policies.data && <KeyEditorDialog
        state={editor}
        models={models.data.backends}
        policies={policies.data.policies}
        production={prefs.data?.production ?? false}
        onClose={() => setEditor(null)}
        onCreated={(key) => { setEditor(null); setSecret(key); }}
        onUpdated={() => setEditor(null)}
      />}
      <SecretDialog value={secret} onClose={() => setSecret(null)} />
      <RevokeDialog target={revokeTarget} onClose={() => setRevokeTarget(null)} onRevoked={refreshKeys} />
      <RotateDialog target={rotateTarget} onClose={() => setRotateTarget(null)} onRotated={(key) => {
        setRotateTarget(null);
        setSecret(key);
      }} />
    </div>
  );
}
