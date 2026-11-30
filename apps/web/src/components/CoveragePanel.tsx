import type { Coverage } from "@hauntproof/engine";
import { Check, TriangleAlert } from "lucide-react";

interface CoveragePanelProps {
  coverage: Coverage;
  onSelectLine: (line: number) => void;
}

export function CoveragePanel({ coverage, onSelectLine }: CoveragePanelProps) {
  const missing = coverage.unsupported.length;
  const percent = coverage.total > 0 ? Math.round((coverage.supported / coverage.total) * 100) : 0;
  return (
    <div>
      <div className="rounded-[8px] border border-border bg-bg p-4">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-[13px] font-medium text-text">
            {missing ? <TriangleAlert aria-hidden="true" className="text-warn" size={16} strokeWidth={1.5} /> : <Check aria-hidden="true" className="text-ok" size={16} strokeWidth={1.5} />}
            {coverage.total === 0 ? "Nothing parsed yet" : missing ? `${missing} construct${missing === 1 ? "" : "s"} not modelled` : "Everything parsed is modelled"}
          </span>
          <span className="font-mono text-[13px] tabular-nums text-text">{coverage.supported}/{coverage.total}</span>
        </div>
        {coverage.total > 0 && (
          <div aria-hidden="true" className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-surface-2">
            <span className={missing ? "bg-warn" : "bg-ok"} style={{ width: `${percent}%` }} />
          </div>
        )}
        <p className="mt-3 text-[12px] leading-5 text-text-2">Unsupported triggers and conditions are explored as unknown either way. Unsupported actions are treated as doing nothing.</p>
      </div>
      {missing > 0 && (
        <ul className="mt-5 flex flex-col gap-1.5">
          {coverage.unsupported.map((item, index) => (
            <li data-testid="coverage-item" key={`${item.automationId}-${item.reason}-${index}`}>
              <button className="flex w-full items-start gap-3 rounded-control border border-border bg-bg px-3 py-2.5 text-left transition-colors duration-[120ms] enabled:hover:border-warn" disabled={!item.range} onClick={() => item.range && onSelectLine(item.range.start.line)} type="button">
                <span className="w-9 shrink-0 font-mono text-[11px] tabular-nums text-warn">{item.range ? `L${item.range.start.line}` : "–"}</span>
                <span className="min-w-0">
                  <span className="block truncate font-mono text-[12px] text-text">{item.automationId}</span>
                  <span className="mt-0.5 block text-[12px] leading-[18px] text-text-2">{item.reason}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
