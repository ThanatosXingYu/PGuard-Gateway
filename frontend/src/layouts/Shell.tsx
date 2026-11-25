import {
  Activity,
  Beaker,
  Blocks,
  Gauge,
  History,
  MessageSquareText,
  SlidersHorizontal,
} from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";

const navigation = [
  { to: "/", label: "Overview", icon: Gauge, end: true },
  { to: "/playground", label: "Playground", icon: MessageSquareText },
  { to: "/policies", label: "Policies", icon: SlidersHorizontal },
  { to: "/requests", label: "Requests", icon: History },
  { to: "/backends", label: "Backends", icon: Blocks },
  { to: "/evaluations", label: "Evaluation", icon: Beaker },
];

export function Shell() {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Activity size={18} /></span>
          <span>PGuard</span>
          <span className="brand-sub">Gateway</span>
        </div>
        <nav className="nav">
          {navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? "nav-item active" : "nav-item")}>
              <Icon size={17} strokeWidth={1.8} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="tiny-label">CONTROL PLANE</span>
          <span className="muted">OpenAI-compatible</span>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
