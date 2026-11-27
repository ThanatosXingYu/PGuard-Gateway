import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, type Preferences } from "../api/client";
import type { BackendHealth } from "../api/types";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { useWords } from "../words";

function Defaults({ initial, models }: { initial: Preferences; models: BackendHealth[] }) {
  const { w, name } = useWords();
  const [draft, setDraft] = useState<Preferences>({
    default_backend: initial.default_backend,
    retain_days: initial.retain_days,
    protocol: initial.protocol,
    debug_events: initial.debug_events,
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
  return (
    <form className="surface form-flow" onSubmit={submit}>
      <fieldset disabled={save.isPending}>
        <legend>{w("网关默认设置", "Gateway defaults")}</legend>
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
          {w("请求记录保留天数", "Days to keep request history")}
          <input
            required
            type="number"
            min="1"
            max="3650"
            value={draft.retain_days || ""}
            onChange={(e) => update({ retain_days: Number(e.target.value) })}
          />
        </label>
        <small>
          {w(
            "保存后，从下一次写入审计记录开始清理超期记录。",
            "After saving, the next audit write removes expired records.",
          )}
        </small>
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
        <label className="inline-check">
          <input
            type="checkbox"
            checked={draft.debug_events}
            onChange={(e) => update({ debug_events: e.target.checked })}
          />
          {w("工作台默认显示风险事件", "Show risk events by default in the Playground")}
        </label>
      </fieldset>
      <footer className="form-actions">
        <span role="status">
          {save.isSuccess
            ? w("已保存到网关", "Saved to gateway")
            : save.isError
              ? w("保存失败，请重试。", "Save failed. Please retry.")
              : ""}
        </span>
        <button className="button primary" disabled={save.isPending}>
          <Save size={15} />
          {w("保存设置", "Save settings")}
        </button>
      </footer>
    </form>
  );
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
        <Defaults initial={prefs.data} models={models.data.backends} />
      ) : (
        <p role="status">
          {prefs.isError || models.isError
            ? w("无法读取设置", "Unable to load settings")
            : w("正在读取设置…", "Loading settings…")}
        </p>
      )}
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
        <p>
          {w("程序调用密钥", "Application access key")} ·{" "}
          {prefs.data
            ? prefs.data.api_key_configured
              ? w("已设置", "Configured")
              : w("未设置", "Not configured")
            : "…"}
        </p>
        <Link to="/policies">{w("管理当前使用的保护策略", "Manage active protection policy")}</Link>
      </section>
    </div>
  );
}
