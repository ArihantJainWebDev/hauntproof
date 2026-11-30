import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

interface DrawerProps {
  title: string;
  eyebrow: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  side?: "left" | "right";
  /** Element to focus on open instead of the close button. */
  initialFocus?: () => HTMLElement | null;
}

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]):not([tabindex='-1']), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

/**
 * Modal side sheet: moves focus in, keeps Tab inside, closes on Escape, and
 * returns focus to the opener. The effect runs once per open, so parent
 * re-renders do not move focus.
 */
export function Drawer({ title, eyebrow, onClose, children, wide = false, side = "right", initialFocus }: DrawerProps) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialFocusRef = useRef(initialFocus);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (initialFocusRef.current?.() ?? closeRef.current)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[aria-hidden='true']"));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panelRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div className={`fixed inset-0 z-50 flex ${side === "left" ? "justify-start" : "justify-end"}`} role="presentation">
      <div aria-hidden="true" className="absolute inset-0 bg-bg/70" onClick={() => onCloseRef.current()} />
      <aside
        aria-labelledby={titleId}
        aria-modal="true"
        className={`relative flex h-full w-full flex-col border-border bg-surface shadow-popover ${side === "left" ? "border-r" : "border-l"} ${wide ? "max-w-[560px]" : "max-w-[440px]"}`}
        ref={panelRef}
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div>
            <p className="eyebrow">{eyebrow}</p>
            <h2 className="mt-1 text-[18px] font-semibold tracking-[-0.01em] text-text" id={titleId}>{title}</h2>
          </div>
          <button aria-label="Close" className="btn btn-ghost btn-sm btn-icon" onClick={onClose} ref={closeRef} type="button"><X aria-hidden="true" size={16} strokeWidth={1.5} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
      </aside>
    </div>
  );
}
