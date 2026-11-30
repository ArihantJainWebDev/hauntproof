import type { ReactNode } from "react";

/** Pane title bar. It stays at the top while the pane scrolls. */
export function PaneHeader({ title, meta }: { title: string; meta?: ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex h-11 shrink-0 items-center justify-between gap-3 rounded-t-[10px] border-b border-border bg-surface px-4">
      <h2 className="text-[13px] font-semibold text-text">{title}</h2>
      {meta !== undefined && <div className="flex min-w-0 items-center gap-2 truncate text-[12px] text-text-2">{meta}</div>}
    </div>
  );
}
