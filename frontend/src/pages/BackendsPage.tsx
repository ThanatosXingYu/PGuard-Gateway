import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  Cloud,
  Cpu,
  Loader2,
  Pencil,
  PlayCircle,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Search,
  Send,
  Server,
  Trash2,
  X,
  Download,
  Eye,
  EyeOff,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError, protocolNames, type Protocol, type ModelOptions } from "../api/client";
import { ProfileOptions } from "../components/ProfileOptions";
import type { BackendHealth, GuardStatus } from "../api/types";
import { Skeleton } from "../components/ui";
import { useWords } from "../words";
import "./models.css";

function problem(code: string | undefined, w: ReturnType<typeof useWords>["w"]) {
  if (code === "http_401" || code === "http_403")
    return w(
      "服务拒绝了密钥。请更新服务商提供的密钥。",
      "The service rejected the key. Check the provider credential.",
    );
  if (code === "model_missing")
    return w(
      "服务可以访问，但模型列表里没有这个名称。请编辑连接并重新读取模型列表。",
      "Service is reachable, but the model name was not listed. Edit the connection and read the names again.",
    );
  if (code === "default_in_use")
    return w("请先在系统设置中选择另一个默认模型。", "Choose a different default model in Settings first.");
  if (code === "invalid_address" || code === "http_404")
    return w(
      "请填写服务的接口根地址，通常以 /v1 结尾。",
      "Check the API base address. It typically ends in /v1.",
    );
  if (code === "provider_insufficient_balance")
    return w("模型服务账户余额不足，请充值或切换其他模型。", "The model account has insufficient balance. Top up or use another model.");
  if (code === "provider_unauthorized")
    return w("模型服务拒绝了凭据，请更新服务商密钥。", "The model provider rejected the credential. Update its key.");
  if (code === "provider_rate_limit" || code === "model_rate_limit")
    return w("模型已达到请求频率限制，请稍后重试。", "The model reached its request rate limit. Retry later.");
  return w(
    "请确认模型服务已启动，并核对地址、端口和密钥。",
    "Check that the model server is running and verify the address, port and key.",
  );
}

function ModelActions({ row, children }: { row: BackendHealth; children: ReactNode }) {
  const { w } = useWords();
  const reply = useMutation({
    mutationFn: async () => {
      const start = performance.now();
      const base = {
        model: row.model ?? row.backend_id,
        pguard: { backend: row.backend_id, policy: "playground-unprotected" },
        stream: false,
      };
      const prompt = "Reply with only the lowercase word ok.";
      const result = row.upstream_protocol === "anthropic" ? await api.messages({...base,messages:[{role:"user",content:prompt}],max_tokens:64}) : row.upstream_protocol === "responses"
        ? await api.responses({ ...base, input: prompt, max_output_tokens: 64 })
        : await api.chat({ ...base, messages: [{ role: "user", content: prompt }], max_tokens: 64 });
      const text = result.choices[0]?.message.content?.trim() ?? "";
      return { text, matched: result.pguard.status === "completed" && text.toLowerCase() === "ok",
        elapsed: Math.round(performance.now() - start), requestId: result.pguard.request_id, status: result.pguard.status };
    },
  });
  return <>
    {reply.data && <div role="status" className={`profile-test-result ${reply.data.matched ? "ok-text" : "bad-text"}`}>
      <span>{reply.data.matched ? w("已收到 ok", "Received ok") :
        reply.data.status === "completed" ? w("已收到回复，内容与 ok 不符", "Reply differed from ok") :
          w("请求未正常完成", "Request did not complete")} · {reply.data.elapsed} ms</span>
      {!reply.data.matched && reply.data.text && <q>{reply.data.text.slice(0, 120)}</q>}
      <Link to={"/requests?id=" + encodeURIComponent(reply.data.requestId)}>{w("查看请求记录", "View request")}</Link>
    </div>}
    {reply.isError && <p role="alert" className="profile-test-result bad-text">
      {reply.error instanceof ApiError ? problem(reply.error.code, w) :
        w("回复测试失败，请检查连接配置。", "Reply test failed. Check the connection settings.")}
    </p>}
    <div className="action-line profile-actions">
      <button type="button" className="button" disabled={reply.isPending} onClick={() => reply.mutate()}>
        {reply.isPending ? <Loader2 className="spin" size={14}/> : <Send size={14}/>}
        {reply.isPending ? w("等待回复", "Waiting for reply") : w("测试回复", "Test reply")}
      </button>
      {children}
    </div>
  </>;
}

const guardStateLabels: Record<GuardStatus["state"], [string, string]> = {
  not_installed: ["未安装", "Not installed"],
  downloading: ["下载中", "Downloading"],
  installed: ["已安装", "Installed"],
  loading: ["加载中", "Loading"],
  ready: ["就绪", "Ready"],
  failed: ["失败", "Failed"],
};

function GuardPanel() {
  const { w } = useWords();
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ["guard"],
    queryFn: api.guard,
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      return state === "downloading" || state === "loading" ? 2000 : false;
    },
  });
  const install = useMutation({
    mutationFn: api.installGuard,
    onSuccess: () => {
      window.setTimeout(() => void client.invalidateQueries({ queryKey: ["guard"] }), 2500);
    },
  });
  const start = useMutation({
    mutationFn: api.startGuardWorker,
    onSuccess: () => {
      window.setTimeout(() => void client.invalidateQueries({ queryKey: ["guard"] }), 2500);
    },
  });
  const test = useMutation({ mutationFn: api.testGuard });
  const data = status.data;
  if (status.isLoading) {
    return <section className="guard-panel" aria-busy="true">
      <Skeleton lines={4}/>
    </section>;
  }
  const progress = data?.total_bytes ? Math.min(100, Math.round(data.downloaded_bytes / data.total_bytes * 100)) : 0;
  const state = data?.state ?? "not_installed";
  const device = data?.worker?.device || data?.device || "auto";
  return (
    <section className="guard-panel" aria-labelledby="guard-panel-title">
      <div className="guard-panel-head">
        <div className="guard-panel-icon"><ShieldCheck size={22}/></div>
        <div>
          <h2 id="guard-panel-title">{w("本地安全评分模型", "Local safety scoring model")}</h2>
          <p>
            {w(
              "DeepSeek Flash 负责生成回答；Qwen3Guard 负责给输入和输出评分。两者角色不同。",
              "DeepSeek Flash generates replies. Qwen3Guard scores input and output. They have different roles.",
            )}
          </p>
        </div>
        <span className={`guard-state guard-state-${state}`}>
          {w(...guardStateLabels[state])}
        </span>
      </div>
      <div className="guard-panel-meta">
        <span><strong>{w("评分模型", "Scoring model")}</strong> Qwen3Guard-Stream-0.6B</span>
        <span><strong>{w("运行设备", "Device")}</strong> {device}</span>
        <span><strong>{w("许可证", "License")}</strong> {data?.model.license ?? "Apache-2.0"}</span>
      </div>
      {state === "downloading" && (
        <div className="guard-progress" role="status">
          <span style={{width: progress + "%"}}/>
          <b>{progress}%</b>
        </div>
      )}
      {data?.error && <p role="alert" className="bad-text">{data.error}</p>}
      <div className="action-line guard-actions">
        {(state === "not_installed" || state === "failed") && (
          <button className="button primary" disabled={install.isPending} onClick={() => install.mutate()}>
            {install.isPending ? <Loader2 className="spin" size={14}/> : <Download size={14}/>}
            {w("安装评分模型", "Install scoring model")}
          </button>
        )}
        {state === "installed" && (
          <button className="button primary" disabled={start.isPending} onClick={() => start.mutate()}>
            {start.isPending ? <Loader2 className="spin" size={14}/> : <Power size={14}/>}
            {w("启动评分服务", "Start scoring service")}
          </button>
        )}
        {state === "ready" && (
          <button className="button" disabled={test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? <Loader2 className="spin" size={14}/> : <PlayCircle size={14}/>}
            {w("测试评分", "Test scoring")}
          </button>
        )}
        {test.data && <span role="status" className="ok-text">
          {w("评分服务正常", "Scoring service is working")} · {String(test.data.risk_level ?? "Safe")} · {String(test.data.latency_ms ?? "—")} ms
        </span>}
        {test.isError && <span role="alert" className="bad-text">
          {w("评分测试失败", "Scoring test failed")} · {(test.error as ApiError).code ?? ""}
        </span>}
        <Link className="back-link" to="/guide#connect">{w("查看安装说明", "Installation guide")}</Link>
      </div>
    </section>
  );
}

function ModelEditor({
  initial,
  onSaved,
  close,
}: {
  initial?: BackendHealth;
  onSaved: (id: string) => void;
  close: () => void;
}) {
  const { w } = useWords();
  const sheet = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = sheet.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const [label, setLabel] = useState(initial?.label || "");
  const [address, setAddress] = useState(initial?.base_url ?? "");
  const [upstreamProtocol, setUpstreamProtocol] = useState<Protocol>(initial?.upstream_protocol ?? "chat");
  const [options,setOptions] = useState<ModelOptions>(initial?.options ?? {});
  const [model, setModel] = useState(initial?.model || "");
  const [modelSearch,setModelSearch] = useState("");
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [keyLoading, setKeyLoading] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [makeDefault, setDefault] = useState(false);
  const canRevealSavedKey = Boolean(initial?.has_key && address === initial.base_url && !clearKey);
  const readCatalog = () => api.discover({
    base_url: address.trim(), api_key: clearKey ? "" : key || undefined, connection_id: initial?.backend_id,
    upstream_protocol: upstreamProtocol, proxy: options.proxy,
  });
  const latency = useMutation({
    mutationFn: async () => {
      const started = performance.now();
      const { models } = await readCatalog();
      return { ms: Math.round(performance.now() - started), listed: models.includes(model.trim()) };
    },
  });
  const discovery = useMutation({
    mutationFn: readCatalog,
    onSuccess: ({ models }) => {
      if (models.length === 1) setModel(models[0]);
    },
  });
  const save = useMutation({
    mutationFn: () =>
      api.saveModel(initial?.backend_id, {
        label: label.trim() || model.trim().slice(0, 80),
        base_url: address.trim(),
        model: model.trim(),
        api_key: clearKey ? "" : key || undefined,
        make_default: makeDefault,
        upstream_protocol: upstreamProtocol,
        options,
      }),
    onSuccess: ({ id }) => onSaved(id),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }
  async function toggleKeyVisibility() {
    if (showKey) {
      setShowKey(false);
      return;
    }
    if (!key && canRevealSavedKey && initial) {
      setKeyLoading(true);
      setKeyError("");
      try {
        const saved = await api.backendCredential(initial.backend_id);
        setKey(saved.api_key);
        setShowKey(true);
      } catch {
        setKeyError(w("无法读取已保存的密钥，请稍后重试。", "Could not read the saved key. Try again."));
      } finally {
        setKeyLoading(false);
      }
      return;
    }
    setShowKey(true);
  }
  return (
    <dialog className="model-sheet" aria-labelledby="model-editor-title" ref={sheet}
      onCancel={event => { event.preventDefault(); close(); }}>
      <header className="model-sheet-head">
        <h2 id="model-editor-title">{initial ? w("编辑模型连接", "Edit connection") : w("添加模型", "Add a model")}</h2>
        <button className="icon-button" aria-label={w("关闭编辑", "Close editor")} onClick={close}><X size={18}/></button>
      </header>
      <form className="form-flow" onSubmit={submit}>
        <fieldset disabled={save.isPending || discovery.isPending || latency.isPending}>
          <legend>{w("连接信息", "Connection details")}</legend>
          <label>
            {w("服务接口", "Upstream API")}
            <select value={upstreamProtocol} onChange={(event) => { setUpstreamProtocol(event.target.value as Protocol); latency.reset(); }}>
              <option value="chat">OpenAI Chat Completions</option>
              <option value="responses">OpenAI Responses</option>
              <option value="anthropic">Anthropic Messages</option>
              <option value="ollama">Ollama Chat</option>
            </select>
          </label>
          <label>
            {w("服务地址（Base URL）", "Service address (Base URL)")}
            <input
              required
              type="url"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                setKey("");
                setShowKey(false);
                setKeyError("");
                setClearKey(false);
                latency.reset();
                discovery.reset();
              }}
              placeholder="https://api.example.com/v1"
            />
          </label>
          <small>
            {w("使用服务商提供的 HTTPS 接口根地址，或本机软件显示的地址，例如 http://127.0.0.1:11434/v1。",
                "Use your provider’s HTTPS API base URL or the address shown in your local model app, such as http://127.0.0.1:11434/v1.")}
          </small>
          <label>
            {w("服务密钥（API Key，按需填写）", "Service key (API Key, if required)")}
            <div className="password-control model-key-control">
              <input
                type={showKey ? "text" : "password"}
                autoComplete="new-password"
                disabled={clearKey}
                value={key}
                aria-invalid={Boolean(keyError)}
                onChange={(e) => {
                  setKey(e.target.value);
                  setKeyError("");
                  latency.reset();
                  discovery.reset();
                }}
                placeholder={
                  canRevealSavedKey
                    ? "****************"
                    : w("本机服务通常可以留空", "Usually optional for local services")
                }
              />
              <button
                type="button"
                className="icon-button"
                disabled={clearKey || keyLoading}
                aria-pressed={showKey}
                aria-label={showKey ? w("隐藏服务密钥", "Hide service key") : w("显示服务密钥", "Show service key")}
                title={showKey ? w("隐藏服务密钥", "Hide service key") : w("显示服务密钥", "Show service key")}
                onClick={() => void toggleKeyVisibility()}
              >
                {keyLoading ? <Loader2 className="spin" size={16}/> : showKey ? <EyeOff size={16}/> : <Eye size={16}/>}
              </button>
            </div>
            {canRevealSavedKey && (
              <small>{w(
                "已保存的密钥默认隐藏；点击右侧按钮显示，或直接输入新密钥覆盖。",
                "The saved key is hidden by default. Use the button to reveal it, or enter a replacement.",
              )}</small>
            )}
            {keyError && <small role="alert" className="bad-text">{keyError}</small>}
          </label>
          {initial?.has_key && address === initial.base_url && (
            <label className="inline-check">
              <input type="checkbox" checked={clearKey} onChange={(e) => {
                setClearKey(e.target.checked);
                setKey("");
                setShowKey(false);
                setKeyError("");
                latency.reset();
                discovery.reset();
              }}/>
              {w("清除已保存的密钥", "Remove saved key")}
            </label>
          )}
          <label>
            {w("模型 ID", "Model ID")}
            <input
              required
              maxLength={200}
              value={model}
              onChange={(e) => { setModel(e.target.value); latency.reset(); }}
              placeholder={w("填写服务中显示的完整名称", "Exact name from the service")}
            />
          </label>
          <button
            type="button"
            className="button"
            disabled={!address.trim()}
            onClick={() => { latency.reset(); discovery.mutate(); }}
          >
            <RefreshCw size={14} />
            {discovery.isPending ? w("正在读取…", "Reading…") : w("读取可用模型", "Read available models")}
          </button>
          {discovery.isError && (
            <p role="alert">
              {problem((discovery.error as ApiError).code, w)}
            </p>
          )}
          {discovery.data && (
            <div className="stack">
              <input type="search" aria-label={w("筛选模型 ID","Filter model IDs")} placeholder={w("筛选模型 ID","Filter model IDs")}
                value={modelSearch} onChange={e=>setModelSearch(e.target.value)}/>
              <label>{w("从返回的列表中选择", "Choose from the returned list")}
              <select
                value={discovery.data.models.includes(model) ? model : ""}
                onChange={(e) => { setModel(e.target.value); latency.reset(); }}
              >
                <option value="">
                  {discovery.data.models.length
                    ? w("选择模型名称", "Select a model")
                    : w("服务中还没有模型", "No models available")}
                </option>
                {discovery.data.models.filter(id=>id.toLowerCase().includes(modelSearch.trim().toLowerCase())).map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
              </label>
            </div>
          )}
          <label>
            {w("显示名称（选填）", "Display name (optional)")}
            <input
              value={label}
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={w("例如：我的本地助手", "For example: My local assistant")}
            />
          </label>
          <label className="inline-check">
            <input type="checkbox" checked={makeDefault} onChange={(e) => setDefault(e.target.checked)} />
            {w("设为默认模型", "Use as default model")}
          </label>
          <ProfileOptions value={options} protocol={upstreamProtocol} change={next=>{setOptions(next);latency.reset();}}/>
        </fieldset>
        {latency.data && <p role="status" className="model-draft-result">
          {w("服务可达", "Service reachable")} · {w("模型列表往返耗时", "Model catalog round trip")} {latency.data.ms} ms
          {model.trim() && <small>{latency.data.listed ? w("列表中已找到此模型。", "The catalog lists this model.") :
            w("服务列表中未找到此模型 ID。", "The catalog does not list this model ID.")}</small>}
        </p>}
        {latency.isError && <p role="alert" className="error-box">{problem((latency.error as ApiError).code, w)}</p>}
        {save.isError && (
          <p role="alert" className="error-box">
            {w("保存失败，请检查地址和必填项。", "Could not save. Check the address and required fields.")}
          </p>
        )}
        <footer className="form-actions">
          <button type="button" className="button" disabled={save.isPending || latency.isPending || discovery.isPending || !address.trim()}
            onClick={() => latency.mutate()}>
            {latency.isPending ? <Loader2 className="spin" size={14}/> : <RefreshCw size={14}/>}
            {latency.isPending ? w("正在测试", "Testing") : w("测试连通性", "Test connectivity")}
          </button>
          <button type="button" className="button" onClick={close}>{w("取消", "Cancel")}</button>
          <button className="button primary" disabled={save.isPending || discovery.isPending || latency.isPending}>
            <Check size={15} />
            {w("保存连接", "Save connection")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

export function BackendsPage() {
  const { w, name } = useWords();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const catalog = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const [removing, setRemoving] = useState("");
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const check = useMutation({
    mutationFn: api.checkBackend,
    onSuccess: () => client.invalidateQueries({ queryKey: ["backends"] }),
  });
  const remove = useMutation({
    mutationFn: api.removeModel,
    onSuccess: () => {
      setRemoving("");
      client.invalidateQueries({ queryKey: ["backends"] });
    },
  });
  const rows = (catalog.data?.backends ?? []).filter(row => row.mode !== "mock_native");
  const edited = rows.find((row) => row.backend_id === params.get("edit"));
  const defaultId = catalog.data?.default_backend;
  const visible = rows.filter(row =>
    [name(row.label), row.model, row.base_url, row.upstream_protocol]
      .some(term => term?.toLowerCase().includes(search.trim().toLowerCase()))
  ).sort((a, b) => Number(b.backend_id === defaultId) - Number(a.backend_id === defaultId));
  const editor = (params.has("add") || edited) && (
      <ModelEditor
        key={edited?.backend_id || params.get("add")}
        initial={edited}
        close={() => setParams({}, {replace:true})}
        onSaved={(id) => {
          client.invalidateQueries({ queryKey: ["backends"] });
          client.invalidateQueries({ queryKey: ["preferences"] });
          client.invalidateQueries({ queryKey: ["overview"] });
          check.reset();
          remove.reset();
          setRemoving("");
          setRevision(value => value + 1);
          setSearch("");
          setParams({ saved: id }, {replace:true});
        }}
      />
    );
  return (
    <div className="page model-page">
      <header className="page-head">
        <div>
          <h1>{w("模型管理", "Model management")}</h1>
          <p className="page-subtitle">
            {w(
              "管理工作台使用的模型连接、接口与评分能力。",
              "Manage model connections, protocols and scoring capabilities.",
            )}
          </p>
        </div>
        <Link className="button primary" to="/backends?add">
          <Plus size={16} />
          {w("添加模型", "Add a model")}
        </Link>
      </header>
      {catalog.isError && (
        <div role="alert" className="error-box">
          {w("无法读取模型连接。", "Could not load model connections.")}{" "}
          <button className="button" onClick={() => void catalog.refetch()}>{w("重试", "Retry")}</button>
        </div>
      )}
      <GuardPanel />
      {catalog.isLoading ? <Skeleton panel lines={8}/> : <>
      <div className="model-tools">
        <h2 className="model-count">{w("已接入模型", "Configured models")} <span>{rows.length}</span></h2>
        <label className="model-search"><Search size={16}/>
          <input type="search" placeholder={w("搜索模型或地址", "Search models or addresses")}
            aria-label={w("搜索模型", "Search models")} value={search} onChange={e => setSearch(e.target.value)}/>
        </label>
      </div>
      {catalog.data && !visible.length && <div className="empty-state">
        <Cloud size={23}/>
        <div>{rows.length
          ? w("没有匹配的模型连接。", "No matching connections.")
          : w("点击「添加模型」接入第一个回复模型。", "Add a reply model to create your first connection.")}</div>
      </div>}
      <section className="model-grid" aria-label={w("模型连接", "Model connections")}>
        {visible.map((row) => {
          const id = row.backend_id;
          const Icon = row.type === "remote_openai_compatible" ? Cloud : Server;
          const checking = check.isPending && check.variables === id;
          const tested = check.data?.backend_id === id ? check.data : row;
          return (
            <article className="model-profile" key={id}>
              <div className="profile-head">
                <div className="profile-mark"><Icon size={23}/></div>
                <span>{row.type === "remote_openai_compatible" ? w("云端服务", "Cloud service") : w("本地服务", "Local service")}</span>
                {defaultId === id && <span className="profile-default"><Check size={13}/>{w("默认", "Default")}</span>}
              </div>
              <div className="connection-info">
                <h2>{name(row.label)}</h2>
                <div className="profile-meta">
                  <span className="profile-protocol"><Cpu size={13}/>{protocolNames[row.upstream_protocol??"chat"]}</span>
                  {tested.checked_at && <span className={`profile-health health-${tested.status}`}><i/>{tested.status === "ok" ? w("服务可达", "Reachable") : w("需检查", "Needs attention")}</span>}
                </div>
                <dl className="profile-properties">
                  <dt>{w("模型 ID", "Model ID")}</dt><dd>{row.model || id}</dd>
                  <dt>{w("服务地址", "Address")}</dt><dd>{row.base_url || w("本机运行", "Local runtime")}</dd>
                </dl>
                <details className="model-details">
                  <summary>{w("模型能力", "Model capabilities")}</summary>
                  <p>
                    {row.mode === "proxy"
                        ? w(
                            "支持聊天。这个连接不提供风险分数，网关无法据此执行拦截规则。",
                            "Supports chat. This connection provides no risk scores for blocking rules.",
                          )
                        : row.mode === "external_guard"
                          ? w(
                              "DeepSeek 生成回答，Qwen3Guard 在发送前后评分。评分模型未就绪时保护不可用。",
                              "DeepSeek generates replies and Qwen3Guard scores input and output. Protection is unavailable until the scorer is ready.",
                            )
                        : row.mode === "hf_local"
                          ? w("使用本机评分模型。", "Uses the local scorer.")
                          : w(
                              "原生评分连接，需要模型服务返回风险数据。",
                              "Native scoring connection. The model service must return risk data.",
                            )}
                  </p>
                  {row.variant && (
                    <p>
                      {w("模型版本", "Variant")} · {row.variant}
                    </p>
                  )}
                  {row.guard_head && (
                    <p>
                      {w("评分组件", "Scoring head")} · {row.guard_head}
                    </p>
                  )}
                  {row.mode !== "proxy" && <button className="button" disabled={check.isPending} onClick={() => check.mutate(id)}>
                    {checking ? <Loader2 className="spin" size={14}/> : <RefreshCw size={14}/>}
                    {w("验证评分能力", "Verify scoring capabilities")}
                  </button>}
                </details>
                {params.get("saved") === id && !tested.checked_at && (
                  <p role="status" className="ok-text">
                    {w(
                      "连接已保存。",
                      "Connection saved.",
                    )}
                  </p>
                )}
                {tested.checked_at && (
                  <p role="status" className={tested.status === "ok" ? "ok-text" : "bad-text"}>
                    {tested.status === "ok"
                      ? w("上次服务检查", "Last service check")
                      : problem(tested.detail ?? undefined, w)}{" "}
                    · {new Date(tested.checked_at).toLocaleTimeString()}
                  </p>
                )}
                {row.mode !== "proxy" && tested.probes && Object.keys(tested.probes).length > 0 && (
                  <div className="status-row">
                    {Object.entries(tested.probes).map(([probe, status]) => (
                      <span key={probe} className="status-pill">
                        {({prefill: w("输入评分", "Input scoring"), decode: w("输出评分", "Output scoring"),
                          gateway_interrupt: w("网关中断", "Gateway interruption")})[probe] ?? probe}
                        {" · "}
                        {({verified: w("已验证", "Verified"), missing: w("未收到证据", "No evidence"),
                          failed: w("检查失败", "Check failed"), unchecked: w("未检查", "Not checked")})[status]}
                      </span>
                    ))}
                  </div>
                )}
                {check.isError && check.variables === id && (
                  <p role="alert">{w("检查失败，请重试。", "Check failed. Please retry.")}</p>
                )}
                {removing === id && (
                  <div className="action-line">
                    <span>
                      {w(
                        "移除这个网关连接？模型文件会保留。",
                        "Remove this connection? The installed model stays in place.",
                      )}
                    </span>
                    <button
                      className="button danger"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(id)}
                    >
                      {w("确认移除", "Confirm removal")}
                    </button>
                    <button className="button" onClick={() => setRemoving("")}>
                      {w("取消", "Cancel")}
                    </button>
                    {remove.isError && problem((remove.error as ApiError).code, w)}
                  </div>
                )}
              </div>
              <ModelActions key={`${id}-${revision}`} row={row}>
                <Link className="button profile-try" to={"/playground?backend=" + encodeURIComponent(id)}>
                  {w("试用", "Try model")}
                  <ArrowRight size={14} />
                </Link>
                {row.managed && (
                  <>
                    <Link
                      className="icon-button"
                      aria-label={w("编辑连接", "Edit connection")}
                      title={w("编辑连接", "Edit connection")}
                      to={"/backends?edit=" + id}
                    >
                      <Pencil size={15} />
                    </Link>
                    <button
                      className="icon-button"
                      aria-label={w("移除连接", "Remove connection")}
                      title={w("移除连接", "Remove connection")}
                      onClick={() => setRemoving(id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </ModelActions>
            </article>
          );
        })}
      </section>
      </>}
      {editor}
      <Link to="/guide#connect" className="back-link">
        {w("第一次连接模型？查看逐步教程", "First connection? Open the walkthrough")}
        <ArrowRight size={15} />
      </Link>
    </div>
  );
}
