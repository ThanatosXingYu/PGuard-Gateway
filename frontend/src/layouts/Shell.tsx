import {
  Activity,
  Beaker,
  BookOpen,
  Blocks,
  Cloud,
  Gauge,
  History,
  Languages,
  MessageSquareText,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Settings2,
} from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";

export function Shell() {
  const { username, logout } = useAuth();
  const { t, toggleLanguage, language } = useI18n();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("pguard.sidebar") === "collapsed");
  const groups = [
    {
      label: t("operations"),
      items: [
        { to: "/", label: t("overview"), icon: Gauge, end: true },
        { to: "/guide", label: t("tutorial"), icon: BookOpen },
        { to: "/playground", label: t("playground"), icon: MessageSquareText },
        { to: "/requests", label: t("requests"), icon: History },
      ],
    },
    {
      label: t("governance"),
      items: [
        { to: "/policies", label: t("policies"), icon: SlidersHorizontal },
        { to: "/evaluations", label: t("evaluations"), icon: Beaker },
      ],
    },
    {
      label: t("infrastructure"),
      items: [
        { to: "/backends", label: t("backends"), icon: Blocks },
        { to: "/providers", label: t("providers"), icon: Cloud },
      ],
    },
    {
      label: t("system"),
      items: [{ to: "/settings", label: t("settings"), icon: Settings2 }],
    },
  ];
  return (
    <div className={collapsed ? "shell collapsed" : "shell"}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Activity size={18} /></span>
          <span>PGuard</span>
          <span className="brand-sub">Gateway</span>
          <button className="sidebar-collapse" title={collapsed ? t("expandSidebar") : t("collapseSidebar")} onClick={() => {
            const next = !collapsed;
            setCollapsed(next);
            localStorage.setItem("pguard.sidebar", next ? "collapsed" : "expanded");
          }}>{collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}</button>
        </div>
        <nav className="nav">
          {groups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map(({ to, label, icon: Icon, end }) => (
                <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? "nav-item active" : "nav-item")}>
                  <Icon size={17} strokeWidth={1.8} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="tiny-label">{t("controlPlane")}</span>
          <span className="muted">{t("openaiCompatible")}</span>
          <div className="sidebar-account">
            <span className="account-avatar">P</span>
            <span className="account-name">{username ?? "PGuard"}</span>
            <button className="sidebar-icon" title={t("logout")} onClick={() => void logout()}><LogOut size={15} /></button>
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="main-toolbar">
          <span className="main-user">{username ?? "PGuard"}</span>
          <button className="language-toggle" title={t("language")} onClick={toggleLanguage}>
            <Languages size={15} /> {language === "zh" ? "EN" : "中文"}
          </button>
          <button className="language-toggle" title={t("logout")} onClick={() => void logout()}>
            <LogOut size={15} /> <span className="logout-label">{t("logout")}</span>
          </button>
        </div>
        <Outlet />
      </main>
    </div>
  );
}
