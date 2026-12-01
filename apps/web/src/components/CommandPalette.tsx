import { lazy, Suspense, useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Command as CommandIcon } from "lucide-react";
import { Tip } from "./Tip";

export interface PaletteCommand {
  id: string;
  label: string;
  /** Extra words the filter matches, e.g. entity ids. Never shown. */
  keywords?: string[];
  Icon: LucideIcon;
  /** Shown on the right, e.g. a shortcut or "Ghost 01". */
  hint?: string;
  disabled?: boolean;
  run: () => void;
}

export interface PaletteGroup {
  heading: string;
  commands: PaletteCommand[];
}

// cmdk and its dialog load on first open, so they cost nothing on first paint.
const CommandMenu = lazy(() => import("./CommandMenu"));

/** True for ⌘K on macOS and Ctrl+K elsewhere. */
export const isPaletteShortcut = (event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">) =>
  event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;

/**
 * ⌘K command palette (pick-ui-library: cmdk). The trigger shows the shortcut;
 * the menu itself is a Base UI dialog, so focus is trapped and returns to the
 * opener. Every command is also reachable without the palette.
 */
export function CommandPalette({ groups, compact = false }: { groups: PaletteGroup[]; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      setLoaded(true);
      setOpen((value) => !value);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const shortcut = mac ? "⌘K" : "Ctrl K";
  const button = (
      <button
        aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
        // With text, the visible text is the name (WCAG 2.5.3: voice users say what they see).
        aria-label={compact ? "Open the command menu" : undefined}
        className={`btn btn-ghost btn-sm ${compact ? "btn-icon" : "gap-2 border border-border bg-surface pr-1.5 text-text-2"}`}
        onClick={() => {
          setLoaded(true);
          setOpen(true);
        }}
        onFocus={() => setLoaded(true)}
        onPointerEnter={() => setLoaded(true)}
        type="button"
      >
        <CommandIcon aria-hidden="true" size={16} strokeWidth={1.5} />
        {!compact && <><span>Commands</span> <kbd className="kbd">{shortcut}</kbd></>}
      </button>
  );
  return (
    <>
      {compact ? <Tip label="Commands" shortcut={shortcut}>{button}</Tip> : button}
      {loaded && (
        <Suspense fallback={null}>
          <CommandMenu groups={groups} onOpenChange={setOpen} open={open} />
        </Suspense>
      )}
    </>
  );
}
