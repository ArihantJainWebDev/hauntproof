import type { GhostClass } from "@hauntproof/engine";

export const GHOST_LABEL: Record<GhostClass, string> = {
  poltergeist: "Poltergeist",
  phantom: "Phantom",
  runaway: "Runaway",
  unmet_response: "Unmet response",
};

/** Custom ghost-class glyphs from docs/planning/05 §2.4. Always shown next to a text label. */
export function GhostGlyph({ kind, size = 20, className = "" }: { kind: GhostClass; size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" height={size} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} viewBox="0 0 24 24" width={size}>
      {kind === "poltergeist" && <>
        <path d="M5 10a7 7 0 0 1 12.2-3.8" />
        <path d="M17.5 3v3.5H14" />
        <path d="M19 14a7 7 0 0 1-12.2 3.8" />
        <path d="M6.5 21v-3.5H10" />
      </>}
      {kind === "phantom" && <>
        <path d="M6 21V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21" />
        <path d="M4 21h16" />
        <circle cx="14.5" cy="12.5" fill="currentColor" r="0.8" stroke="none" />
      </>}
      {kind === "runaway" && <path d="M12 12c-1.8-2.3-3.3-3.5-5-3.5a3.5 3.5 0 0 0 0 7c1.7 0 3.2-1.2 5-3.5s3.3-3.5 5-3.5a3.5 3.5 0 0 1 0 7c-1.7 0-3.2-1.2-5-3.5Z" />}
      {kind === "unmet_response" && <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l2.5 1.5" />
        <path d="m4.5 4.5 15 15" />
      </>}
    </svg>
  );
}
