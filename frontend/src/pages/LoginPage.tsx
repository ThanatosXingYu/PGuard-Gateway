import { Activity, ArrowRight, Eye, EyeOff, Languages, ScanLine, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";

import { useAuth } from "../auth";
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
      <div className="login-language">
        <button className="icon-button" title={t("language")} onClick={toggleLanguage}>
          <Languages size={16} />
          <span>{language === "zh" ? "EN" : "中"}</span>
        </button>
      </div>
      <section className="login-story">
        <div className="brand login-brand">
          <span className="brand-mark"><Activity size={20} /></span>
          <span>PGuard</span>
          <span className="brand-sub">Gateway</span>
        </div>
        <div className="login-story-copy">
          <h1>{w("模型调用的安全运行时", "The safety runtime for model calls")}</h1>
          <p>{w(
            "在一个控制面中完成模型接入、输入与输出检查、策略执行和请求审计。",
            "Connect models, inspect input and output, enforce policy and audit requests from one control plane.",
          )}</p>
          <div className="login-flow" aria-label={w("保护链路", "Protection flow")}>
            <div>
              <b><ScanLine size={15}/> {w("输入检查", "Input")}</b>
              <span>{w("识别风险并在调用回复模型前拦截。", "Detect risk before invoking the reply model.")}</span>
            </div>
            <div>
              <b><ShieldCheck size={15}/> {w("策略执行", "Policy")}</b>
              <span>{w("按风险类别和阈值执行处置动作。", "Apply actions by category and threshold.")}</span>
            </div>
            <div>
              <b><Activity size={15}/> {w("运行审计", "Audit")}</b>
              <span>{w("记录模型、阶段、动作和评分耗时。", "Record model, stage, action and scoring latency.")}</span>
            </div>
          </div>
        </div>
      </section>
      <section className="login-form-side">
        <div className="login-panel">
          <div>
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
        </div>
      </section>
    </div>
  );
}

