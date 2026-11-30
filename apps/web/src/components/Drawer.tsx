import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

interface DrawerProps {
  title: string;
  eyebrow: string;
  onClose: () => void;
  children: ReactNode;
}

export function Drawer({ title, eyebrow, onClose, children }: DrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  return <div className="fixed inset-0 z-50 flex justify-end bg-bg/70" role="presentation">
    <button aria-label="Close drawer" className="absolute inset-0 cursor-default" onClick={onClose} tabIndex={-1} type="button" />
    <aside aria-label={title} className="relative h-full w-full max-w-[440px] overflow-y-auto border-l border-border bg-surface p-5 shadow-popover sm:p-7" role="dialog">
      <div className="flex items-start justify-between border-b border-border pb-5"><div><p className="eyebrow">{eyebrow}</p><h2 className="mt-2 font-display text-3xl">{title}</h2></div><button aria-label="Close drawer" className="button-quiet" onClick={onClose} ref={closeRef} type="button"><X size={17} /></button></div>
      <div className="pt-6">{children}</div>
    </aside>
  </div>;
}
