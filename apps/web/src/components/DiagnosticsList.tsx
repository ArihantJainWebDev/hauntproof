import type { Diagnostic } from "@hauntproof/engine";
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from "lucide-react";

interface DiagnosticsListProps {
  diagnostics: Diagnostic[];
  source: string;
  title?: string;
  onSelect: (line: number, column: number) => void;
}

const SEVERITY = {
  error: { Icon: AlertCircle, colour: "text-ghost", label: "Error" },
  warning: { Icon: TriangleAlert, colour: "text-warn", label: "Warning" },
  info: { Icon: Info, colour: "text-accent", label: "Info" },
} as const;

export function DiagnosticsList({ diagnostics, source, title = "Diagnostics", onSelect }: DiagnosticsListProps) {
  const lines = source.split("\n");
  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-text">{title}</h3>
        <span className="text-[12px] tabular-nums text-text-3">{diagnostics.length || "none"}</span>
      </div>
      {diagnostics.length === 0 && (
        <p className="mt-2 flex items-center gap-2 text-[12px] text-text-3"><CheckCircle2 aria-hidden="true" className="text-ok" size={14} strokeWidth={1.5} /> The parser has nothing to report.</p>
      )}
      <ul className="mt-2 flex flex-col gap-1.5">
        {diagnostics.map((diagnostic, index) => {
          const { Icon, colour, label } = SEVERITY[diagnostic.severity];
          const line = diagnostic.range?.start.line;
          const column = diagnostic.range?.start.col ?? 1;
          const snippet = line ? lines[line - 1]?.trim() : undefined;
          const isYamlError = diagnostic.severity === "error" && /yaml/i.test(diagnostic.message);
          return (
            <li key={`${diagnostic.message}-${line ?? "none"}-${index}`}>
              <button className="flex w-full items-start gap-2.5 rounded-control border border-border bg-bg px-3 py-2.5 text-left transition-colors duration-[120ms] enabled:hover:border-text-3 disabled:cursor-default" disabled={!line} onClick={() => line && onSelect(line, column)} type="button">
                <Icon aria-hidden="true" className={`mt-0.5 shrink-0 ${colour}`} size={14} strokeWidth={1.5} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[11px] text-text-3">
                    <span className={colour}>{label}</span>
                    {line && <span className="font-mono tabular-nums">line {line}:{column}</span>}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-[18px] text-text-2">{diagnostic.message}</span>
                  {isYamlError && <span className="mt-0.5 block text-[12px] text-text-3">We can't read this line. HA can't either, probably.</span>}
                  {diagnostic.suggestion && <span className="mt-1 block text-[12px] text-accent">Try: {diagnostic.suggestion}</span>}
                  {snippet && <code className="mt-1.5 block truncate rounded-[4px] bg-surface-2 px-2 py-1 font-mono text-[11px] text-text-2">{snippet}</code>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
