import type { Finding } from "@hauntproof/engine";
import { Info, Play, Wrench } from "lucide-react";
import { GHOST_LABEL, GhostGlyph } from "../../components/GhostGlyph";

export function caseNumber(index: number) {
  return `Ghost ${String(index + 1).padStart(2, "0")}`;
}

interface FindingCardProps {
  finding: Finding;
  index: number;
  isMock: boolean;
  /** Reason the Fix action is unavailable, or null when the fix service is connected. */
  fixUnavailable: string | null;
  onReplay: () => void;
  onFix: () => void;
}

/** One ghost shown as an evidence tag. Every user-derived value is a text node. */
export function FindingCard({ finding, index, isMock, fixUnavailable, onReplay, onFix }: FindingCardProps) {
  const reasonId = `fix-reason-${index}`;
  return (
    <article aria-label={`${caseNumber(index)}: ${GHOST_LABEL[finding.ghostClass]}`} className="overflow-hidden rounded-[8px] border border-ghost/50 bg-bg" data-testid="finding-card">
      <div className="flex items-center justify-between gap-2 whitespace-nowrap border-b border-ghost/25 px-3 py-2">
        <span className="flex items-center gap-2 text-[12px] font-medium text-ghost">
          <GhostGlyph kind={finding.ghostClass} size={16} />
          <span data-testid="ghost-class">{GHOST_LABEL[finding.ghostClass]}</span>
        </span>
        <span className="font-mono text-[12px] text-ghost" data-testid="case-number">{caseNumber(index)}</span>
      </div>
      <div className="p-3.5">
        {(isMock || finding.counterexample.locallyMinimal === true) && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {isMock && <span className="chip h-5 px-2 text-[11px] text-warn"><Info aria-hidden="true" size={16} strokeWidth={1.5} /> Mock data</span>}
            {finding.counterexample.locallyMinimal === true && <span className="chip h-5 px-2 text-[11px] text-ok">Minimal counterexample</span>}
          </div>
        )}
        <h3 className="font-display text-[22px] leading-[1.15] text-text">{finding.title}</h3>
        <p className="mt-2.5 border-l-2 border-ghost/40 pl-2.5 font-mono text-[12px] leading-[18px] text-text-2">{finding.violation.sentence}</p>
        <ul aria-label="Involved automations" className="mt-3 flex flex-wrap gap-1.5">
          {finding.involvedAutomationIds.map((id) => <li key={id}><code className="rounded-[4px] border border-auto/30 px-1.5 py-0.5 font-mono text-[12px] text-auto">{id}</code></li>)}
        </ul>
        <div className="mt-4 flex gap-2">
          <button className="btn btn-secondary btn-sm flex-1" onClick={onReplay} type="button"><Play aria-hidden="true" size={16} strokeWidth={1.5} /> Replay</button>
          <button aria-describedby={fixUnavailable ? reasonId : undefined} className="btn btn-secondary btn-sm" disabled={fixUnavailable !== null} onClick={onFix} type="button"><Wrench aria-hidden="true" size={16} strokeWidth={1.5} /> Fix</button>
        </div>
        {fixUnavailable && <p className="mt-2 text-[12px] text-text-2" id={reasonId}>{fixUnavailable}</p>}
      </div>
    </article>
  );
}
