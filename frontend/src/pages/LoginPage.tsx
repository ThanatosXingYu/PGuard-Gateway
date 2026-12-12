import { ArrowRight, Eye, EyeOff, Languages, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";

import { useAuth } from "../auth";
import { LoginCodeBackground } from "../components/LoginCodeBackground";
import { useI18n } from "../i18n";
import { useWords } from "../words";

export function LoginPage() {
  const { login, setupPassword } = useAuth();
  const { language, t, toggleLanguage } = useI18n();
  const { w } = useWords();
  const account = useQuery({
    queryKey: ["login-account"],
    queryFn: async (): Promise<{ username: string; setup_required: boolean }> => {
      const response = await fetch("/api/auth/account");
      if (!response.ok) throw new Error("Account unavailable");
      const data = await response.json();
      if (!data.username) throw new Error("Account unavailable");
      return { username: data.username, setup_required: Boolean(data.setup_required) };
    },
  });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    if (!account.data) { setBusy(false); return; }
    if (account.data.setup_required) {
      if (password.length < 8) {
        setError(w("密码至少需要 8 位。", "The password must contain at least 8 characters."));
        setBusy(false);
        return;
      }
      if (password !== confirmPassword) {
        setError(w("两次输入的密码不一致。", "The password confirmation does not match."));
        setBusy(false);
        return;
      }
      const configured = await setupPassword(password, confirmPassword);
      if (!configured) setError(w("密码设置失败，请重试。", "Could not set the password. Try again."));
    } else {
      const authenticated = await login(account.data.username, password);
      if (!authenticated) setError(t("invalidCredentials"));
    }
    setBusy(false);
  }

  const settingUp = Boolean(account.data?.setup_required);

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
            <h1>{settingUp ? w("设置管理员密码", "Set the administrator password") : t("loginTitle")}</h1>
            <p className="page-subtitle">{settingUp
              ? w("首次部署需要设置控制台密码，至少 8 位。", "Set a console password for this deployment. The minimum length is 8 characters.")
              : t("loginSubtitle")}</p>
          </div>
          <form className="login-form" onSubmit={submit}>
            <div className="field">
              <label htmlFor="login-username">{t("username")}</label>
              <input id="login-username" value={account.data?.username ?? ""} disabled autoComplete="username" />
              {account.isError && <button type="button" className="button" onClick={() => void account.refetch()}>
                {w("重新读取登录账户", "Reload account")}
              </button>}
            </div>
            <div className="field">
              <label htmlFor="login-password">{settingUp ? w("设置密码", "New password") : t("password")}</label>
              <div className="password-control">
                <input id="login-password" type={showPassword ? "text" : "password"} value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete={settingUp ? "new-password" : "current-password"} autoFocus />
                <button type="button" className="icon-button" aria-label={showPassword ? w("隐藏密码", "Hide password") : w("显示密码", "Show password")}
                  title={showPassword ? w("隐藏密码", "Hide password") : w("显示密码", "Show password")}
                  onClick={() => setShowPassword((current) => !current)}>
                  {showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}
                </button>
              </div>
            </div>
            {settingUp && <div className="field">
              <label htmlFor="login-password-confirm">{w("再次输入密码", "Confirm password")}</label>
              <input id="login-password-confirm" type={showPassword ? "text" : "password"}
                value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password" />
            </div>}
            {error && <div className="error-box" role="alert">{error}</div>}
            <button className="button primary login-submit"
              disabled={busy || !password || !account.data || (settingUp && confirmPassword.length < 8)}>
              {busy
                ? (settingUp ? w("正在设置…", "Setting up…") : t("loggingIn"))
                : (settingUp ? w("设置密码并进入", "Set password and continue") : t("login"))}
              <ArrowRight size={15} />
            </button>
            <p className="login-field-note">{settingUp
              ? w("密码至少 8 位，不要求包含大写字母或特殊字符。", "Use at least 8 characters. Uppercase letters and special characters are not required.")
              : t("loginSecurityNote")}</p>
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

