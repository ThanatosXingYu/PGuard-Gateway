import {
  Activity,
  BarChart3,
  Beaker,
  BookOpen,
  Cpu,
  Gauge,
  History,
  KeyRound,
  Languages,
  LogOut,
  Menu,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { useWords } from "../words";
import "./shell.css";

export function Shell() {
  const { username, logout } = useAuth();
  const { t, toggleLanguage, language } = useI18n();
  const { w } = useWords();
  const location = useLocation();
  const drawer = useRef<HTMLDialogElement>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("pguard.sidebar") === "collapsed");
  const [tip, setTip] = useState<{ text: string; top: number; left: number } | null>(null);
  const groups = [
    {
      label: w("运行与审计", "Runtime & audit"),
      items: [
        { to: "/", label: t("overview"), icon: Gauge },
        { to: "/usage", label: w("用量与成本", "Usage & cost"), icon: BarChart3 },
        { to: "/model-health", label: w("模型健康", "Model health"), icon: Activity },
        { to: "/requests", label: t("requests"), icon: History },
      ],
    },
    {
      label: w("接入与控制", "Access & controls"),
      items: [
        { to: "/backends", label: w("模型管理", "Model management"), icon: Cpu },
        { to: "/keys", label: w("密钥管理", "API keys"), icon: KeyRound },
        { to: "/policies", label: w("保护策略", "Protection policies"), icon: ShieldCheck },
      ],
    },
    {
      label: w("测试与验证", "Testing & validation"),
      items: [
        { to: "/playground", label: w("试用工作台", "Playground"), icon: MessageSquareText },
        { to: "/evaluations", label: t("evaluations"), icon: Beaker },
      ],
    },
    {
      label: w("帮助与系统", "Help & system"),
      items: [
        { to: "/guide", label: t("tutorial"), icon: BookOpen },
        { to: "/settings", label: t("settings"), icon: Settings2 },
      ],
    },
  ];
  const current = groups.flatMap((g) => g.items).find((i) => i.to === location.pathname)?.label;
  useEffect(() => {
    drawer.current?.close();
    setTip(null);
  }, [location.key]);
  useEffect(() => {
    const media = matchMedia("(min-width: 761px)");
    const reset = () => {
      if (media.matches) drawer.current?.close();
      setTip(null);
    };
    media.addEventListener("change", reset);
    return () => media.removeEventListener("change", reset);
  }, []);
  function navigation(compact: boolean) {
    return (
      <nav aria-label={w("主菜单", "Main navigation")} className="desk-nav">
        {groups.map((g) => (
          <div key={g.items[0].to} className="desk-group">
            <div className="desk-group-name">{g.label}</div>
            {g.items.map(({ to, label, icon: Icon }) => {
              function hint(el: HTMLElement) {
                if (compact) {
                  const box = el.getBoundingClientRect();
                  setTip({ text: label, top: box.top + box.height / 2, left: box.right + 12 });
                }
              }
              return (
                <NavLink
                  key={to}
                  to={to}
                  end={to === "/"}
                  aria-label={label}
                  onFocus={(e) => hint(e.currentTarget)}
                  onBlur={() => setTip(null)}
                  onMouseEnter={(e) => hint(e.currentTarget)}
                  onMouseLeave={() => setTip(null)}
                  onClick={() => drawer.current?.close()}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
    );
  }
  function brand() {
    return (
      <div className="desk-brand">
        <b><img src="/pguard-mark.svg" alt="" /></b>
        <span>
          PGuard <small>Gateway</small>
        </span>
      </div>
    );
  }
  return (
    <div className={"desk" + (collapsed ? " rail" : "")}>
      <a className="skip-link" href="#main-content">{w("跳到主要内容", "Skip to main content")}</a>
      <aside className="desk-side" id="desktop-nav">
        <div className="desk-side-head">
          {brand()}
          <button
            className="desk-collapse"
            aria-controls="desktop-nav"
            aria-expanded={!collapsed}
            title={collapsed ? t("expandSidebar") : t("collapseSidebar")}
            aria-label={collapsed ? t("expandSidebar") : t("collapseSidebar")}
            onClick={() => {
              setTip(null);
              localStorage.setItem("pguard.sidebar", collapsed ? "expanded" : "collapsed");
              setCollapsed(!collapsed);
            }}
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>
        {navigation(collapsed)}
      </aside>
      <div className="desk-body">
        <header className="desk-bar">
          <button
            className="icon-button mobile-menu"
            aria-label={w("打开菜单", "Open menu")}
            onClick={() => drawer.current?.showModal()}
          >
            <Menu size={19} />
          </button>
          <strong className="crumb">{current}</strong>
          <span className="bar-spacer" />
          <span className="desk-user">
            <span className="desk-user-avatar">{username?.slice(0, 1).toUpperCase() ?? "P"}</span>
            <span className="desk-user-name">{username}</span>
          </span>
          <button className="language-toggle" title={t("language")} onClick={toggleLanguage}>
            <Languages size={15} />
            {language === "zh" ? "EN" : "中文"}
          </button>
          <button
            className="icon-button"
            title={t("logout")}
            aria-label={t("logout")}
            onClick={() => void logout()}
          >
            <LogOut size={15} />
          </button>
        </header>
        <main className="desk-content" id="main-content">
          <Outlet />
        </main>
      </div>
      <dialog
        ref={drawer}
        className="nav-drawer"
        aria-label={w("导航菜单", "Navigation menu")}
        onClick={(e) => {
          if (e.target === e.currentTarget) drawer.current?.close();
        }}
      >
        <div className="drawer-inner">
          <header>
            {brand()}
            <button
              className="icon-button"
              aria-label={w("关闭菜单", "Close menu")}
              onClick={() => drawer.current?.close()}
            >
              <X size={18} />
            </button>
          </header>
          {navigation(false)}
        </div>
      </dialog>
      {tip && (
        <div className="rail-tooltip" role="tooltip" style={{ top: tip.top, left: tip.left }}>
          {tip.text}
        </div>
      )}
    </div>
  );
}
