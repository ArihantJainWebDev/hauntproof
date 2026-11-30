import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

interface DrawerProps {
  title: string;
  eyebrow: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

/** Side sheet: moves focus in, closes on Escape, and returns focus to the opener. */
export function Drawer({ title, eyebrow, onClose, children, wide = false }: DrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      opener?.focus();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
      <button aria-label="Close panel" className="absolute inset-0 cursor-default bg-bg/70" onClick={onClose} tabIndex={-1} type="button" />
      <aside aria-labelledby="drawer-title" aria-modal="true" className={`relative flex h-full w-full flex-col border-l border-border bg-surface shadow-popover ${wide ? "max-w-[520px]" : "max-w-[440px]"}`} role="dialog">
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div>
            <p className="eyebrow">{eyebrow}</p>
            <h2 className="mt-1 text-[18px] font-semibold tracking-[-0.01em] text-text" id="drawer-title">{title}</h2>
          </div>
          <button aria-label="Close" className="btn btn-ghost btn-sm btn-icon" onClick={onClose} ref={closeRef} type="button"><X aria-hidden="true" size={16} strokeWidth={1.5} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
      </aside>
    </div>
  );
}
