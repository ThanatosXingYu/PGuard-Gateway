import { LogOut, Languages, ShieldCheck } from "lucide-react";

import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { Panel } from "../components/ui";

export function SettingsPage() {
  const { username, logout } = useAuth();
  const { language, setLanguage, t } = useI18n();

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
    </div>
  );
}

