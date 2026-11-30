import type { Finding } from "@hauntproof/engine";
import { Info, Play, Wrench } from "lucide-react";
import { GHOST_LABEL, GhostGlyph } from "../../components/GhostGlyph";

export function caseNumber(index: number) {
  return `Ghost ${String(index + 1).padStart(2, "0")}`;
}

export function FindingCard({ finding, index, isMock, onReplay }: { finding: Finding; index: number; isMock: boolean; onReplay: () => void }) {
  return (
    <article aria-label={`${caseNumber(index)}: ${GHOST_LABEL[finding.ghostClass]}`} className="overflow-hidden rounded-[8px] border border-ghost/50 bg-bg">
      <div className="flex items-center justify-between gap-2 whitespace-nowrap border-b border-ghost/25 bg-ghost/5 px-3 py-2">
        <span className="flex items-center gap-2 text-[12px] font-medium text-ghost">
          <GhostGlyph kind={finding.ghostClass} size={16} />
          {GHOST_LABEL[finding.ghostClass]}
        </span>
        <span className="font-mono text-[11px] text-ghost/80">{caseNumber(index)}</span>
      </div>
      <div className="p-3.5">
        {(isMock || finding.counterexample.locallyMinimal === true) && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {isMock && <span className="chip h-5 px-2 text-[11px] text-warn"><Info aria-hidden="true" size={11} strokeWidth={1.5} /> Mock data</span>}
            {finding.counterexample.locallyMinimal === true && <span className="chip h-5 px-2 text-[11px] text-ok">Minimal counterexample</span>}
          </div>
        )}
        <h3 className="font-display text-[22px] leading-[1.15] text-text">{finding.title}</h3>
        <p className="mt-2.5 border-l-2 border-ghost/40 pl-2.5 font-mono text-[11px] leading-[18px] text-text-2">{finding.violation.sentence}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {finding.involvedAutomationIds.map((id) => <code className="rounded-[4px] border border-auto/30 bg-auto/5 px-1.5 py-0.5 font-mono text-[11px] text-auto" key={id}>{id}</code>)}
        </div>
        <div className="mt-4 flex gap-2">
          <button className="btn btn-secondary btn-sm flex-1" onClick={onReplay} type="button"><Play aria-hidden="true" size={13} strokeWidth={1.5} /> Replay</button>
          <button aria-disabled="true" className="btn btn-ghost btn-sm" disabled title="Available once fixes are connected." type="button"><Wrench aria-hidden="true" size={13} strokeWidth={1.5} /> Fix</button>
        </div>
      </div>
    </article>
  );
}
