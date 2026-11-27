import { Activity, ArrowRight, Languages } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";

import { useAuth } from "../auth";
import { useI18n } from "../i18n";

export function LoginPage() {
  const { login } = useAuth();
  const { language, t, toggleLanguage } = useI18n();
  const account = useQuery({
    queryKey: ["login-account"],
    queryFn: async (): Promise<string> => {
      const response = await fetch("/api/auth/account");
      if (!response.ok) throw new Error("Account unavailable");
      const data = await response.json();
      if (!data.username) throw new Error("Account unavailable");
      return data.username;
    },
  });
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    if (!account.data) { setBusy(false); return; }
    const authenticated = await login(account.data, password);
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
            <input value={account.data ?? ""} disabled autoComplete="username" aria-label={t("username")} />
            {account.isError && <button type="button" className="button" onClick={() => void account.refetch()}>
              {language === "zh" ? "重新读取登录账户" : "Reload account"}
            </button>}
          </div>
          <div className="field">
            <label>{t("password")}</label>
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password" autoFocus aria-label={t("password")} />
          </div>
          {error && <div className="error-box">{error}</div>}
          <button className="button primary login-submit" disabled={busy || !password || !account.data}>
            {busy ? t("loggingIn") : t("login")} <ArrowRight size={15} />
          </button>
        </form>
      </div>
    </div>
  );
}

