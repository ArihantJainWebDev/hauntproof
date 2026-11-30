import type { Coverage } from "@hauntproof/engine";
import { Check, Minus, TriangleAlert } from "lucide-react";

export type CoverageStatus = "none" | "ok" | "warn";

export function coverageStatus(coverage: Coverage): CoverageStatus {
  if (coverage.total === 0) return "none";
  return coverage.unsupported.length > 0 ? "warn" : "ok";
}

/** Visible chip text (Req 10.1). */
export function coverageText(coverage: Coverage): string {
  return coverage.total > 0 ? `Coverage ${coverage.supported}/${coverage.total}` : "Coverage –";
}

/**
 * Accessible name (Req 10.2). It starts with the visible chip text so speech
 * users can say what they see (WCAG 2.5.3 Label in Name).
 */
export function coverageAccessibleName(coverage: Coverage): string {
  const n = coverage.unsupported.length;
  if (coverage.total === 0) return "Coverage –, nothing parsed yet";
  return n > 0 ? `${coverageText(coverage)}, ${n} constructs not modelled` : `${coverageText(coverage)}, all constructs modelled`;
}

export function CoverageChip({ coverage, onOpen }: { coverage: Coverage; onOpen: () => void }) {
  const status = coverageStatus(coverage);
  return (
    <button
      aria-label={coverageAccessibleName(coverage)}
      className={`chip h-8 cursor-pointer px-3 transition-colors duration-[120ms] hover:border-text-2 ${status === "warn" ? "border-warn/50 text-warn" : "text-text-2"}`}
      data-status={status}
      onClick={onOpen}
      type="button"
    >
      {status === "ok" && <Check aria-hidden="true" className="text-ok" size={16} strokeWidth={1.5} />}
      {status === "warn" && <TriangleAlert aria-hidden="true" size={16} strokeWidth={1.5} />}
      {status === "none" && <Minus aria-hidden="true" size={16} strokeWidth={1.5} />}
      <span className="font-mono text-[12px] tabular-nums">{coverageText(coverage)}</span>
    </button>
  );
}
