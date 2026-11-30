import type { Coverage } from "@hauntproof/engine";
import { Check, TriangleAlert } from "lucide-react";

interface CoveragePanelProps {
  coverage: Coverage;
  onSelectLine: (line: number) => void;
}

export function CoveragePanel({ coverage, onSelectLine }: CoveragePanelProps) {
  return <div>
    <div className="flex items-center gap-2 border border-border bg-bg p-3"><span className={`flex h-7 w-7 items-center justify-center ${coverage.unsupported.length ? "text-warn" : "text-ok"}`}>{coverage.unsupported.length ? <TriangleAlert size={17} /> : <Check size={17} />}</span><div><p className="font-mono text-[12px] text-text">Coverage {coverage.supported}/{coverage.total}</p><p className="mt-1 text-[11px] text-text-2">{coverage.unsupported.length ? `${coverage.unsupported.length} construct${coverage.unsupported.length === 1 ? "" : "s"} not modelled.` : "Every parsed construct is in the supported subset."}</p></div></div>
    {coverage.unsupported.length > 0 && <div className="mt-5 space-y-2"><p className="eyebrow">Kept opaque</p>{coverage.unsupported.map((item, index) => <button className="flex w-full items-start gap-3 border border-border bg-bg p-3 text-left transition-colors hover:border-warn" key={`${item.automationId}-${item.reason}-${index}`} onClick={() => item.range && onSelectLine(item.range.start.line)} type="button"><span className="font-mono text-[10px] text-warn">{item.range ? `L${item.range.start.line}` : "—"}</span><span><span className="block font-mono text-[11px] text-text">{item.automationId}</span><span className="mt-1 block text-[11px] leading-4 text-text-2">{item.reason}</span></span></button>)}</div>}
    {coverage.total === 0 && <p className="mt-5 text-[12px] leading-5 text-text-2">Coverage appears after the parser finds an automation or a supported construct.</p>}
  </div>;
}
