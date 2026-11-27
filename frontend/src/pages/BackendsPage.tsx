import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cpu,
  FlaskConical,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError, type Protocol } from "../api/client";
import type { BackendHealth } from "../api/types";
import { useWords } from "../words";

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
  return w(
    "请确认模型服务已启动，并核对地址、端口和密钥。",
    "Check that the model server is running and verify the address, port and key.",
  );
}

function ModelEditor({
  initial,
  onSaved,
}: {
  initial?: BackendHealth;
  onSaved: (id: string) => void;
}) {
  const { w } = useWords();
  const [label, setLabel] = useState(initial?.label || "");
  const [address, setAddress] = useState(initial?.base_url ?? "");
  const [upstreamProtocol, setUpstreamProtocol] = useState<Protocol>(initial?.upstream_protocol ?? "chat");
  const [model, setModel] = useState(initial?.model || "");
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [makeDefault, setDefault] = useState(false);
  const discovery = useMutation({
    mutationFn: () => api.discover({ base_url: address.trim(), api_key: key || undefined }),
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
      }),
    onSuccess: ({ id }) => onSaved(id),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }
  return (
    <div className="page narrow">
      <Link className="back-link" to="/backends">
        <ArrowLeft size={15} />
        {w("LLM 管理", "LLM management")}
      </Link>
      <header>
        <h1>{initial ? w("编辑模型连接", "Edit connection") : w("添加模型", "Add a model")}</h1>
        <p className="page-subtitle">
          {w(
            "连接一个已经启动的模型服务。只想熟悉界面？可以先使用内置演示。",
            "Connect a running model service. To try the console first, use the built-in demo.",
          )}
        </p>
      </header>
      <form className="surface form-flow" onSubmit={submit}>
        <fieldset disabled={save.isPending || discovery.isPending}>
          <legend>{w("连接信息", "Connection details")}</legend>
          <label>
            {w("服务接口", "Upstream API")}
            <select value={upstreamProtocol} onChange={(event) => setUpstreamProtocol(event.target.value as Protocol)}>
              <option value="chat">OpenAI Chat Completions</option>
              <option value="responses">OpenAI Responses</option>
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
                setClearKey(false);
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
            <input
              type="password"
              autoComplete="new-password"
              disabled={clearKey}
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                discovery.reset();
              }}
              placeholder={
                initial?.has_key && address === initial.base_url
                  ? w("已保存，留空保留", "Saved; leave blank to keep")
                  : w("本机服务通常可以留空", "Usually optional for local services")
              }
            />
          </label>
          {initial?.has_key && address === initial.base_url && (
            <label className="inline-check">
              <input type="checkbox" checked={clearKey} onChange={(e) => {
                setClearKey(e.target.checked);
                setKey("");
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
              onChange={(e) => setModel(e.target.value)}
              placeholder={w("填写服务中显示的完整名称", "Exact name from the service")}
            />
          </label>
          <button
            type="button"
            className="button"
            disabled={!address.trim()}
            onClick={() => discovery.mutate()}
          >
            <RefreshCw size={14} />
            {discovery.isPending ? w("正在读取…", "Reading…") : w("读取可用模型", "Read available models")}
          </button>
          {discovery.isError && (
            <p role="alert">
              {problem((discovery.error as ApiError).code, w)}{" "}
              {initial?.has_key && w("读取列表时请重新输入密钥。", "Re-enter the key for discovery.")}
            </p>
          )}
          {discovery.data && (
            <label>
              {w("从返回的列表中选择", "Choose from the returned list")}
              <select
                value={discovery.data.models.includes(model) ? model : ""}
                onChange={(e) => setModel(e.target.value)}
              >
                <option value="">
                  {discovery.data.models.length
                    ? w("选择模型名称", "Select a model")
                    : w("服务中还没有模型", "No models available")}
                </option>
                {discovery.data.models.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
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
        </fieldset>
        {save.isError && (
          <p role="alert" className="error-box">
            {w("保存失败，请检查地址和必填项。", "Could not save. Check the address and required fields.")}
          </p>
        )}
        <footer className="form-actions">
          <Link to="/backends">{w("取消", "Cancel")}</Link>
          <button className="button primary" disabled={save.isPending || discovery.isPending}>
            <Check size={15} />
            {w("保存连接", "Save connection")}
          </button>
        </footer>
      </form>
    </div>
  );
}

export function BackendsPage() {
  const { w, name } = useWords();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const catalog = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const [removing, setRemoving] = useState("");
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
  const rows = catalog.data?.backends ?? [];
  const edited = rows.find((row) => row.backend_id === params.get("edit"));
  if (params.has("add") || edited)
    return (
      <ModelEditor
        key={edited?.backend_id || params.get("add")}
        initial={edited}
        onSaved={(id) => {
          client.invalidateQueries({ queryKey: ["backends"] });
          client.invalidateQueries({ queryKey: ["preferences"] });
          client.invalidateQueries({ queryKey: ["overview"] });
          check.reset();
          remove.reset();
          setRemoving("");
          setParams({ saved: id });
        }}
      />
    );
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{w("LLM 管理", "LLM management")}</h1>
          <p className="page-subtitle">
            {w(
              "把本机或云端的模型接入网关，然后到工作台试发一条消息。",
              "Connect a local or cloud model and try it in the Playground.",
            )}
          </p>
        </div>
        <Link className="button primary" to="/backends?add">
          <Plus size={16} />
          {w("添加模型", "Add a model")}
        </Link>
      </header>
      {catalog.isLoading && <p>{w("正在读取连接…", "Loading connections…")}</p>}
      {catalog.isError && (
        <p role="alert" className="error-box">
          {w("无法读取模型连接。", "Could not load model connections.")}
        </p>
      )}
      <section className="surface">
        {rows.map((row) => {
          const id = row.backend_id,
            demo = row.mode === "mock_native",
            Icon = demo ? FlaskConical : Cpu;
          const checking = check.isPending && check.variables === id;
          const tested = check.data?.backend_id === id ? check.data : row;
          return (
            <article className="connection-row" key={id}>
              <div className="connection-icon">
                <Icon size={22} />
              </div>
              <div className="connection-info">
                <h2>
                  {name(row.label)}{" "}
                  {catalog.data?.default_backend === id && (
                    <small className="tag">{w("默认", "Default")}</small>
                  )}
                </h2>
                <p>
                  {demo
                    ? w(
                        "演示 · 使用固定回复，可直接体验工作台和策略。",
                        "Demo · Fixed replies for trying the Playground and policies.",
                      )
                    : row.type === "remote_openai_compatible"
                      ? w("云端服务", "Cloud service")
                      : w("本地服务", "Local service")}
                </p>
                {!demo && (
                  <code>
                    {row.model} · {row.base_url}
                  </code>
                )}
                <details className="model-details">
                  <summary>{w("模型能力", "Model capabilities")}</summary>
                  <p>
                    {demo
                      ? w(
                          "使用演示分数，可以练习规则和查看记录。",
                          "Uses demo scores for trying rules and reviewing records.",
                        )
                      : row.mode === "proxy"
                        ? w(
                            "支持聊天。这个连接不提供风险分数，网关无法据此执行拦截规则。",
                            "Supports chat. This connection provides no risk scores for blocking rules.",
                          )
                        : row.mode === "hf_local"
                          ? w("在生成前给用户的问题评分。", "Scores the question before generation.")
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
                </details>
                {params.get("saved") === id && (
                  <p role="status" className="ok-text">
                    {w(
                      "连接已保存，可以检查服务是否识别了这个模型。",
                      "Connection saved. Check that the service lists this model.",
                    )}
                  </p>
                )}
                {tested.checked_at && (!demo || check.data?.backend_id === id) && (
                  <p role="status" className={tested.status === "ok" ? "ok-text" : "bad-text"}>
                    {tested.status === "ok"
                      ? demo
                        ? w("演示可用", "Demo available")
                        : w("服务已连接，模型可用", "Connected; model available")
                      : problem(tested.detail ?? undefined, w)}{" "}
                    · {new Date(tested.checked_at).toLocaleTimeString()}
                  </p>
                )}
                {tested.probes && Object.keys(tested.probes).length > 0 && (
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
              <div className="action-line">
                <button className="button" disabled={check.isPending} onClick={() => check.mutate(id)}>
                  {checking ? <Loader2 className="spin" size={14} /> : <RefreshCw size={14} />}{" "}
                  {checking ? w("正在检查", "Checking") : w("检查连接", "Check connection")}
                </button>
                <Link className="button" to={"/playground?backend=" + encodeURIComponent(id)}>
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
              </div>
            </article>
          );
        })}
      </section>
      <Link to="/guide#connect" className="back-link">
        {w("第一次连接模型？查看逐步教程", "First connection? Open the walkthrough")}
        <ArrowRight size={15} />
      </Link>
    </div>
  );
}
