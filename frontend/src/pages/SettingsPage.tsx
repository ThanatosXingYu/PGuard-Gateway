import { LogOut, Languages, ShieldCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { Panel } from "../components/ui";
import { api } from "../api/client";

export function SettingsPage() {
  const { username, logout } = useAuth();
  const { language, setLanguage, t } = useI18n();
  const backends = useQuery({ queryKey: ["backends"], queryFn: api.backends });
  const policies = useQuery({ queryKey: ["policies"], queryFn: api.policies });
  const [backend, setBackend] = useState(() => localStorage.getItem("pguard.defaultBackend") ?? "mock-native");
  const [policy, setPolicy] = useState(() => localStorage.getItem("pguard.defaultPolicy") ?? "default");
  const [retention, setRetention] = useState(() => localStorage.getItem("pguard.auditRetention") ?? "30");
  const [rawContent, setRawContent] = useState(() => localStorage.getItem("pguard.rawContent") === "true");
  const [debugAccess, setDebugAccess] = useState(() => localStorage.getItem("pguard.debugAccess") === "true");
  const [saved, setSaved] = useState(false);
  function saveSettings() {
    localStorage.setItem("pguard.defaultBackend", backend);
    localStorage.setItem("pguard.defaultPolicy", policy);
    localStorage.setItem("pguard.auditRetention", retention);
    localStorage.setItem("pguard.rawContent", String(rawContent));
    localStorage.setItem("pguard.debugAccess", String(debugAccess));
    setSaved(true);
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">{t("system")}</span>
          <h1>{t("settingsTitle")}</h1>
          <p className="page-subtitle">{t("settingsSubtitle")}</p>
        </div>
      </header>
      <div className="grid two">
        <Panel title={t("account")}>
          <div className="stack">
            <div className="inline"><ShieldCheck size={17} /><strong>{username ?? "PGuard"}</strong><span className="status-pill">{t("fixedAccount")}</span></div>
            <p className="hint">{t("sessionNote")}</p>
            <p className="hint">{t("loginSecurityNote")}</p>
            <button className="button danger" onClick={() => void logout()}><LogOut size={14} /> {t("logout")}</button>
          </div>
        </Panel>
        <Panel title={t("language")}>
          <div className="stack">
            <div className="inline"><Languages size={17} /><span>{t("language")}</span></div>
            <div className="segmented">
              <button className={language === "zh" ? "active" : ""} onClick={() => setLanguage("zh")}>中文</button>
              <button className={language === "en" ? "active" : ""} onClick={() => setLanguage("en")}>English</button>
            </div>
          </div>
        </Panel>
      </div>
      <Panel title={t("configuration")}>
        <div className="stack">
          <div className="toolbar">
            <div className="field">
              <label>{t("defaultBackend")}</label>
              <select value={backend} onChange={(event) => setBackend(event.target.value)}>
                {backends.data?.backends.map((item) => <option key={item.backend_id} value={item.backend_id}>{item.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label>{t("defaultPolicy")}</label>
              <select value={policy} onChange={(event) => setPolicy(event.target.value)}>
                {policies.data?.policies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>{t("auditRetention")}</label>
              <input type="number" min={1} max={3650} value={retention} onChange={(event) => setRetention(event.target.value)} />
            </div>
          </div>
          <label className="switch"><input type="checkbox" checked={rawContent} onChange={(event) => setRawContent(event.target.checked)} /> {t("rawContent")}</label>
          <label className="switch"><input type="checkbox" checked={debugAccess} onChange={(event) => setDebugAccess(event.target.checked)} /> {t("debugAccess")}</label>
          <div className="inline">
            <span className="status-pill">{import.meta.env.VITE_PGUARD_API_KEY ? t("apiKeyConfigured") : t("apiKeyMissing")}</span>
            <button className="button primary" onClick={saveSettings}>{t("saveSettings")}</button>
            {saved && <span className="success-box">{t("settingsSaved")}</span>}
          </div>
        </div>
      </Panel>
    </div>
  );
}

