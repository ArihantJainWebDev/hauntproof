import type { ReactNode } from "react";

export function PaneHeader({ title, meta }: { title: string; meta?: ReactNode }) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
      <h2 className="text-[13px] font-semibold text-text">{title}</h2>
      {meta !== undefined && <div className="flex min-w-0 items-center gap-2 truncate text-[12px] text-text-2">{meta}</div>}
    </div>
  );
}
