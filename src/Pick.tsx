import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export type PickOption = { value: string; label: string; hint?: string };

/** Dropdown styled like the rest of the app (native <select> menus stay white in dark mode). */
export function Pick({ value, options, onChange, icon, title }: {
  value: string; options: PickOption[]; onChange: (v: string) => void; icon?: React.ReactNode; title?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", key); };
  }, [open]);
  const cur = options.find((o) => o.value === value) ?? options[0];
  return (
    <div className="pick" ref={ref}>
      <button className={`pick-btn ${open ? "on" : ""}`} title={title} onClick={() => setOpen((o) => !o)}>
        {icon}<span>{cur?.label ?? value}</span><ChevronDown size={13} className="pick-chev" />
      </button>
      {open && (
        <div className="pick-menu" role="listbox">
          {options.map((o) => (
            <button key={o.value} role="option" aria-selected={o.value === value} className={o.value === value ? "sel" : ""}
              onClick={() => { onChange(o.value); setOpen(false); }}>
              <span className="pick-txt"><span>{o.label}</span>{o.hint && <small>{o.hint}</small>}</span>
              {o.value === value && <Check size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
