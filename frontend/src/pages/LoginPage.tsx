import { Activity, ArrowRight, Languages } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useAuth } from "../auth";
import { useI18n } from "../i18n";

export function LoginPage() {
  const { login } = useAuth();
  const { language, t, toggleLanguage } = useI18n();
  const [username, setUsername] = useState("PGuard");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const authenticated = await login(username.trim(), password);
    if (!authenticated) setError(t("invalidCredentials"));
    setBusy(false);
  }

  return (
    <div className="login-page">
      <div className="login-language">
        <button className="icon-button" title={t("language")} onClick={toggleLanguage}>
          <Languages size={16} />
          <span>{language === "zh" ? "EN" : "中"}</span>
        </button>
      </div>
      <div className="login-panel">
        <div className="brand login-brand">
          <span className="brand-mark"><Activity size={19} /></span>
          <span>PGuard</span>
          <span className="brand-sub">Gateway</span>
        </div>
        <span className="eyebrow">{t("controlPlane")}</span>
        <h1>{t("loginTitle")}</h1>
        <p className="page-subtitle">{t("loginSubtitle")}</p>
        <form className="login-form" onSubmit={submit}>
          <div className="field">
            <label>{t("username")}</label>
            <input value={username} onChange={(event) => setUsername(event.target.value)}
              autoComplete="username" aria-label={t("username")} required />
          </div>
          <div className="field">
            <label>{t("password")}</label>
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password" autoFocus aria-label={t("password")} />
          </div>
          {error && <div className="error-box">{error}</div>}
          <button className="button primary login-submit" disabled={busy || !password}>
            {busy ? t("loggingIn") : t("login")} <ArrowRight size={15} />
          </button>
        </form>
      </div>
    </div>
  );
}

