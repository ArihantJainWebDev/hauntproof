import type { Diagnostic } from "@hauntproof/engine";
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from "lucide-react";

interface DiagnosticsListProps {
  diagnostics: Diagnostic[];
  source: string;
  title: string;
  emptyText?: string;
  /** Marks every entry with the Mock label (Req 8.1). */
  isMock?: boolean;
  onSelect: (line: number, column: number) => void;
}

const SEVERITY = {
  error: { Icon: AlertCircle, colour: "text-ghost", label: "Error" },
  warning: { Icon: TriangleAlert, colour: "text-warn", label: "Warning" },
  info: { Icon: Info, colour: "text-accent", label: "Info" },
} as const;

/** The parser's message prefix for unreadable YAML (ingest-and-ir yamlDocument.ts). */
export const YAML_SYNTAX_PREFIX = "YAML syntax error";
export const YAML_ERROR_QUIP = "We can't read this line. HA can't either, probably.";

export function DiagnosticsList({ diagnostics, source, title, emptyText = "The parser has nothing to report.", isMock = false, onSelect }: DiagnosticsListProps) {
  const lines = source.split("\n");
  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-text">{title}</h3>
        <span className="text-[12px] tabular-nums text-text-2">{diagnostics.length || "none"}</span>
      </div>
      {diagnostics.length === 0 && (
        <p className="mt-2 flex items-center gap-2 text-[12px] text-text-2"><CheckCircle2 aria-hidden="true" className="text-ok" size={16} strokeWidth={1.5} /> {emptyText}</p>
      )}
      <ul className="mt-2 flex flex-col gap-1.5">
        {diagnostics.map((diagnostic, index) => {
          const { Icon, colour, label } = SEVERITY[diagnostic.severity];
          const line = diagnostic.range?.start.line;
          const column = diagnostic.range?.start.col ?? 1;
          const isYamlError = diagnostic.severity === "error" && diagnostic.message.startsWith(YAML_SYNTAX_PREFIX);
          const snippet = line && isYamlError ? lines[line - 1] : line ? lines[line - 1]?.trim() : undefined;
          return (
            <li key={`${diagnostic.message}-${line ?? "none"}-${index}`}>
              <button className="flex w-full items-start gap-2.5 rounded-control border border-border bg-bg px-3 py-2.5 text-left transition-colors duration-[120ms] enabled:hover:border-text-2 disabled:cursor-default" disabled={!line} onClick={() => line && onSelect(line, column)} type="button">
                <Icon aria-hidden="true" className={`mt-0.5 shrink-0 ${colour}`} size={16} strokeWidth={1.5} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-[12px] text-text-2">
                    <span className={colour}>{label}</span>
                    {line && <span className="font-mono tabular-nums">line {line}:{column}</span>}
                    {isMock && <span className="chip h-5 px-2 text-[11px] text-warn" data-testid="mock-label"><Info aria-hidden="true" size={16} strokeWidth={1.5} /> Mock data</span>}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-[18px] text-text-2">{diagnostic.message}</span>
                  {isYamlError && <span className="mt-0.5 block text-[12px] text-text-2">{YAML_ERROR_QUIP}</span>}
                  {diagnostic.suggestion && <span className="mt-1 block text-[12px] text-accent">Try: {diagnostic.suggestion}</span>}
                  {snippet && <code className="mt-1.5 block truncate whitespace-pre rounded-[4px] bg-surface-2 px-2 py-1 font-mono text-[12px] text-text-2">{snippet}</code>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
