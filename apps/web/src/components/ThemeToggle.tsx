import { Moon, Sun } from "lucide-react";

import type { Theme } from "../store/workspaceStore";

export type { Theme };

const OPTIONS: Array<{ value: Theme; label: string; Icon: typeof Sun }> = [
  { value: "daylight", label: "Daylight", Icon: Sun },
  { value: "seance", label: "Séance", Icon: Moon },
];

export function ThemeToggle({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  return (
    <div aria-label="Theme" className="flex items-center rounded-control border border-border bg-surface p-0.5" role="group">
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          aria-label={`${label} theme`}
          aria-pressed={theme === value}
          className={`flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-[12px] font-medium transition-colors duration-[120ms] ${theme === value ? "bg-surface-2 text-text" : "text-text-2 hover:text-text"}`}
          key={value}
          onClick={() => setTheme(value)}
          type="button"
        >
          <Icon aria-hidden="true" size={16} strokeWidth={1.5} />
          <span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}
