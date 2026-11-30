import type { Diagnostic } from "@hauntproof/engine";
import { AlertCircle, Info, TriangleAlert } from "lucide-react";

interface DiagnosticsListProps {
  diagnostics: Diagnostic[];
  source: string;
  title?: string;
  onSelect: (line: number, column: number) => void;
}

function Icon({ severity }: { severity: Diagnostic["severity"] }) {
  if (severity === "error") return <AlertCircle aria-hidden="true" className="text-ghost" size={14} strokeWidth={1.7} />;
  if (severity === "warning") return <TriangleAlert aria-hidden="true" className="text-warn" size={14} strokeWidth={1.7} />;
  return <Info aria-hidden="true" className="text-accent" size={14} strokeWidth={1.7} />;
}

export function DiagnosticsList({ diagnostics, source, title = "Diagnostics", onSelect }: DiagnosticsListProps) {
  if (diagnostics.length === 0) {
    return <div className="border-t border-border pt-4"><p className="eyebrow">{title}</p><p className="mt-2 text-[11px] text-text-3">No diagnostics. The parser is listening.</p></div>;
  }

  const lines = source.split("\n");
  return <div className="border-t border-border pt-4"><div className="flex items-center justify-between"><p className="eyebrow">{title}</p><span className="font-mono text-[10px] text-warn">{diagnostics.length} notice{diagnostics.length === 1 ? "" : "s"}</span></div><div className="mt-3 space-y-2">
    {diagnostics.map((diagnostic, index) => {
      const line = diagnostic.range?.start.line;
      const column = diagnostic.range?.start.col ?? 1;
      const snippet = line ? lines[line - 1]?.trim() : undefined;
      return <button className="group flex w-full items-start gap-2 border border-border bg-bg p-2.5 text-left transition-colors hover:border-text-3" key={`${diagnostic.message}-${line ?? "none"}-${index}`} onClick={() => line && onSelect(line, column)} type="button">
        <span className="mt-0.5 shrink-0"><Icon severity={diagnostic.severity} /></span>
        <span className="min-w-0"><span className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-text-3"><span>{diagnostic.severity}</span>{line && <span className="font-mono normal-case">line {line}:{column}</span>}</span><span className="mt-1 block text-[11px] leading-4 text-text-2">{diagnostic.message}</span>{diagnostic.suggestion && <span className="mt-1 block text-[10px] leading-4 text-accent">Suggestion: {diagnostic.suggestion}</span>}{snippet && <code className="mt-2 block truncate border-l-2 border-border pl-2 font-mono text-[10px] text-text-3">{snippet}</code>}</span>
      </button>;
    })}
  </div></div>;
}
