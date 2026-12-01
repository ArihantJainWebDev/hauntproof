import type { Finding, InvestigationResult } from "@hauntproof/engine";
import { GHOST_LABEL } from "../../components/GhostGlyph";
import { FindingCard, caseNumber } from "./FindingCard";

interface FindingsListProps {
  result: InvestigationResult | null;
  isMock: boolean;
  fixUnavailable: string | null;
  onReplay: (finding: Finding) => void;
  onFix: (finding: Finding) => void;
  onSeeAssumptions: () => void;
}

/** Text announced once when a séance completes (Req 9.5). Not per progress tick. */
export function announcement(result: InvestigationResult | null): string {
  if (!result) return "";
  if (result.findings.length === 0) return `No ghosts found in ${result.bound.sequences} sequences.`;
  const items = result.findings.map((finding, index) => `${caseNumber(index)}, ${GHOST_LABEL[finding.ghostClass]}: ${finding.title}.`);
  return `${result.findings.length} ghost${result.findings.length === 1 ? "" : "s"} found. ${items.join(" ")}`;
}

export function FindingsList({ result, isMock, fixUnavailable, onReplay, onFix, onSeeAssumptions }: FindingsListProps) {
  const findings = result?.findings ?? [];
  return (
    <div className="flex flex-1 flex-col border-t border-border">
      <div className="flex h-11 items-center justify-between px-4">
        <h2 className="text-[13px] font-semibold text-text">Findings</h2>
        {result && <span className={`chip h-6 ${findings.length ? "border-ghost/40 text-ghost" : "text-ok"}`}>{findings.length} ghost{findings.length === 1 ? "" : "s"}</span>}
      </div>
      <p aria-live="polite" className="sr-only">{announcement(result)}</p>
      <div className="flex flex-col gap-3 px-4 pb-4">
        {findings.map((finding, index) => (
          <FindingCard
            finding={finding}
            fixUnavailable={fixUnavailable}
            index={index}
            isMock={isMock}
            key={finding.id}
            onFix={() => onFix(finding)}
            onReplay={() => onReplay(finding)}
          />
        ))}
        {!result && <p className="rounded-[8px] border border-dashed border-border px-3 py-6 text-center text-[13px] text-text-2">No ghosts yet. Hold a séance to look for them.</p>}
        {result && findings.length === 0 && (
          <p className="text-[13px] leading-5 text-text-2">
            No ghosts found in {result.bound.sequences} sequences of ≤{result.bound.maxCommands} events. That's a bound, not a blessing.{" "}
            {!result.assumptions.environmentEnabled && <>Room physics was off for this séance, so ghosts that travel through the room could not appear.{" "}</>}
            <button className="text-accent underline underline-offset-2" onClick={onSeeAssumptions} type="button">See assumptions</button>.
          </p>
        )}
      </div>
    </div>
  );
}
