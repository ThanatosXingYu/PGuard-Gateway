import { ArrowRight, Eye, EyeOff, Languages, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";

import { useAuth } from "../auth";
import { LoginCodeBackground } from "../components/LoginCodeBackground";
import { useI18n } from "../i18n";
import { useWords } from "../words";

export function LoginPage() {
  const { login } = useAuth();
  const { language, t, toggleLanguage } = useI18n();
  const { w } = useWords();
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
  const [showPassword, setShowPassword] = useState(false);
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
      <LoginCodeBackground />
      <header className="login-topbar">
        <div className="brand login-brand">
          <span className="brand-mark"><img src="/pguard-mark.svg" alt="" /></span>
          <span>PGuard</span>
          <span className="brand-sub">Gateway</span>
        </div>
        <button className="language-toggle login-language" title={t("language")} onClick={toggleLanguage}>
          <Languages size={15} />
          <span>{language === "zh" ? "EN" : "中文"}</span>
        </button>
      </header>
      <main className="login-main">
        <div className="login-panel">
          <div className="login-panel-heading">
            <span className="login-panel-mark"><img src="/pguard-mark.svg" alt="" /></span>
            <h1>{t("loginTitle")}</h1>
            <p className="page-subtitle">{t("loginSubtitle")}</p>
          </div>
          <form className="login-form" onSubmit={submit}>
            <div className="field">
              <label htmlFor="login-username">{t("username")}</label>
              <input id="login-username" value={account.data ?? ""} disabled autoComplete="username" />
              {account.isError && <button type="button" className="button" onClick={() => void account.refetch()}>
                {w("重新读取登录账户", "Reload account")}
              </button>}
            </div>
            <div className="field">
              <label htmlFor="login-password">{t("password")}</label>
              <div className="password-control">
                <input id="login-password" type={showPassword ? "text" : "password"} value={password}
                  onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" autoFocus />
                <button type="button" className="icon-button" aria-label={showPassword ? w("隐藏密码", "Hide password") : w("显示密码", "Show password")}
                  title={showPassword ? w("隐藏密码", "Hide password") : w("显示密码", "Show password")}
                  onClick={() => setShowPassword((current) => !current)}>
                  {showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}
                </button>
              </div>
            </div>
            {error && <div className="error-box" role="alert">{error}</div>}
            <button className="button primary login-submit" disabled={busy || !password || !account.data}>
              {busy ? t("loggingIn") : t("login")} <ArrowRight size={15} />
            </button>
            <p className="login-field-note">{t("loginSecurityNote")}</p>
          </form>
          <div className="login-runtime-note">
            <ShieldCheck size={15} />
            <span>{w(
              "输入与输出分段评分，关键请求保留审计记录。",
              "Input and output are scored in stages, with auditable request records.",
            )}</span>
          </div>
        </div>
      </main>
      <footer className="login-footer">
        <span>{w("模型安全控制平面", "Model safety control plane")}</span>
        <span>PGuard Gateway</span>
      </footer>
    </div>
  );
}

