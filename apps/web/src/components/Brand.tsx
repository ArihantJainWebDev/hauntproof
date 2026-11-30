/** Wordmark: a house outline with a small ghost standing in the doorway. */
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <a aria-label="Hauntproof home" className="group flex shrink-0 items-center gap-2.5 rounded-control" href="#/">
      <svg aria-hidden="true" className="h-[26px] w-[26px] text-accent" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} viewBox="0 0 26 26">
        <path d="M3.5 11.5 13 3.5l9.5 8" />
        <path d="M6 9.6V22.5h14V9.6" />
        <path d="M9.6 22.5v-5.3a3.4 3.4 0 0 1 6.8 0v5.3l-1.13-.9-1.14.9-1.13-.9-1.13.9-1.14-.9z" />
        <circle cx="11.9" cy="17.2" fill="currentColor" r="0.65" stroke="none" />
        <circle cx="14.1" cy="17.2" fill="currentColor" r="0.65" stroke="none" />
      </svg>
      <span className={`text-[15px] font-semibold tracking-[-0.01em] text-text ${compact ? "hidden sm:inline" : ""}`}>Hauntproof</span>
    </a>
  );
}
