import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { Moon, Sun } from "lucide-react";
import type { Theme } from "../store/workspaceStore";

export type { Theme };

const OPTIONS: Array<{ value: Theme; label: string; Icon: typeof Sun }> = [
  { value: "daylight", label: "Daylight", Icon: Sun },
  { value: "seance", label: "Séance", Icon: Moon },
];

/** Daylight | Séance, on Base UI ToggleGroup (one pressed at a time, arrow keys move between them). */
export function ThemeToggle({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  return (
    <ToggleGroup
      aria-label="Theme"
      className="flex items-center rounded-control border border-border bg-surface p-0.5"
      onValueChange={(value) => {
        const next = value[0];
        if (next === "daylight" || next === "seance") setTheme(next);
      }}
      value={[theme]}
    >
      {OPTIONS.map(({ value, label, Icon }) => (
        <Toggle
          aria-label={`${label} theme`}
          className="flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-[12px] font-medium text-text-2 transition-colors duration-[120ms] hover:text-text data-[pressed]:bg-surface-2 data-[pressed]:text-text"
          key={value}
          value={value}
        >
          <Icon aria-hidden="true" size={16} strokeWidth={1.5} />
          <span className="hidden sm:inline">{label}</span>
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
