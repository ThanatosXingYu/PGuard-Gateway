import { CircleHelp } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

export function FieldHelp({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="field-help" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className="field-help-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
      >
        <CircleHelp size={16} />
      </button>
      {open && (
        <span className="field-help-popup" id={id} role="tooltip">
          {children}
        </span>
      )}
    </span>
  );
}
