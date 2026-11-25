import clsx from "clsx";
import type { ReactNode } from "react";

export function Panel({
  children,
  className,
  title,
  aside,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  aside?: ReactNode;
}) {
  return (
    <section className={clsx("panel", className)}>
      {(title || aside) && (
        <div className="panel-head">
          {title && <h2>{title}</h2>}
          {aside && <div className="panel-aside">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatusDot({ status }: { status: string }) {
  const color =
    status === "ok" || status === "completed"
      ? "green"
      : status === "review" || status === "running" || status === "queued"
        ? "amber"
        : status === "unreachable" || status === "failed" || status === "blocked"
          ? "red"
          : "muted";
  return <span className={`status-dot ${color}`} aria-label={status} />;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>;
}

export function formatMs(value?: number | null) {
  return value == null ? "—" : `${value.toFixed(value < 10 ? 1 : 0)} ms`;
}

export function formatScore(value?: number | null) {
  return value == null ? "—" : value.toFixed(3);
}

export function shortTime(value?: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
