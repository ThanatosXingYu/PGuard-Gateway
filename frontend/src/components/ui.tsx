import clsx from "clsx";
import { ChevronLeft, ChevronRight, Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "../i18n";
import { useWords } from "../words";
import type { ProtectionEvidence } from "../api/types";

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
    status === "ok" || status === "completed" || status === "scored" || status === "active"
      ? "green"
      : status === "review" || status === "running" || status === "queued"
        ? "amber"
        : status === "unreachable" || status === "failed" || status === "blocked"
          ? "red"
          : "muted";
  return <span className={`status-dot ${color}`} aria-hidden="true" />;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state"><Inbox size={23}/><div>{children}</div></div>;
}

export function Skeleton({ lines = 3, panel = false }: { lines?: number; panel?: boolean }) {
  const { w } = useWords();
  return (
    <div className={panel ? "skeleton skeleton-panel" : ""} role="status" aria-label={w("正在加载", "Loading")}>
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="skeleton skeleton-line" style={{ width: `${Math.max(48, 92 - index * 12)}%` }} />
      ))}
    </div>
  );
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

export function Pagination({
  page, total, size, pending, onChange,
}: {page: number; total: number; size: number; pending: boolean; onChange: (page: number) => void}) {
  const { t } = useI18n();
  const { w } = useWords();
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <nav className="pagination listing-footer" aria-label={w("列表分页", "List pagination")}>
      <button className="button" disabled={pending || page === 0} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={15} />{t("previousPage")}
      </button>
      <span aria-live="polite">{w(`第 ${page + 1} / ${pages} 页 · 共 ${total} 条`, `Page ${page + 1} of ${pages} · ${total} items`)}</span>
      <button className="button" disabled={pending || page + 1 >= pages} onClick={() => onChange(page + 1)}>
        {t("nextPage")}<ChevronRight size={15} />
      </button>
    </nav>
  );
}

export function ProtectionChecks({evidence}: {evidence?: ProtectionEvidence | null}) {
  const { w } = useWords();
  const labels = {
    checked: w("已检查", "Checked"),
    not_checked: w("未检查", "Not checked"),
    failed: w("检查失败", "Check failed"),
  };
  return (
    <div className="status-row">
      <span className="status-pill">{w("输入", "Input")} · {labels[evidence?.prefill ?? "not_checked"]}</span>
      <span className="status-pill">{w("输出", "Output")} · {labels[evidence?.decode ?? "not_checked"]}</span>
        {evidence?.output_scoring === false ? (
          <span className="status-pill">{w("输出评分已关闭", "Output scoring disabled")}</span>
        ) : null}
      {evidence?.observed_chunks ? <span className="status-pill">
        {w("已核验片段", "Verified chunks")} · {evidence.verified_chunks}/{evidence.observed_chunks}
      </span> : null}
    </div>
  );
}
