import type { Coverage } from "@hauntproof/engine";
import { CircleHelp, Info, PanelLeft, X } from "lucide-react";
import { Brand } from "../../components/Brand";
import { CommandPalette, type PaletteGroup } from "../../components/CommandPalette";
import { CoverageChip } from "../../components/CoverageChip";
import { SampleSelector } from "../../components/SampleSelector";
import { Tip } from "../../components/Tip";
import { ThemeToggle, type Theme } from "../../components/ThemeToggle";
import type { SampleFixture } from "../../samples";
import type { MockControls } from "../../services/types";

interface HeaderProps {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  samples: SampleFixture[];
  selectedSample: string | null;
  onSelectSample: (id: string) => void;
  coverage: Coverage;
  onOpenCoverage: () => void;
  onOpenAssumptions: () => void;
  isMock: boolean;
  mockControls?: MockControls;
  onScenarioChange?: () => void;
  /** Present only in the 900–1279 px layout, where Sources is a drawer. */
  onOpenSources?: () => void;
  /** ⌘K commands for this workspace. */
  palette?: PaletteGroup[];
}

export function Header(props: HeaderProps) {
  const { mockControls } = props;
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-bg">
      <div className="flex h-14 items-center justify-between gap-3 px-4 threepane:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Brand compact />
          <span aria-hidden="true" className="h-5 w-px bg-border" />
          <SampleSelector onChange={props.onSelectSample} samples={props.samples} value={props.selectedSample} />
          {props.onOpenSources && (
            <button className="btn btn-secondary btn-sm" onClick={props.onOpenSources} type="button"><PanelLeft aria-hidden="true" size={16} strokeWidth={1.5} /> Sources</button>
          )}
          {props.isMock && <span className="chip hidden border-warn/40 text-warn md:inline-flex" data-testid="mock-label"><Info aria-hidden="true" size={16} strokeWidth={1.5} /> Mock data</span>}
          {mockControls && (
            <label className="hidden items-center gap-1.5 text-[12px] text-text-2 twopane:flex">
              Scenario
              <select
                className="h-8 rounded-control border border-border bg-surface px-2 text-[12px] text-text"
                defaultValue={mockControls.getScenario()}
                onChange={(event) => { mockControls.setScenario(event.target.value); props.onScenarioChange?.(); }}
              >
                {mockControls.scenarios.map((scenario) => <option key={scenario} value={scenario}>{scenario}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          {props.palette && <CommandPalette compact groups={props.palette} />}
          <span className="hidden sm:block"><CoverageChip coverage={props.coverage} onOpen={props.onOpenCoverage} /></span>
          <button aria-label="Open assumptions" className="btn btn-ghost btn-sm" onClick={props.onOpenAssumptions} type="button"><CircleHelp aria-hidden="true" size={16} strokeWidth={1.5} /><span className="hidden xl:inline">Assumptions</span></button>
          <ThemeToggle setTheme={props.setTheme} theme={props.theme} />
          <Tip label="Exit to the landing page"><a aria-label="Exit to the landing page" className="btn btn-ghost btn-sm btn-icon" href="#/"><X aria-hidden="true" size={16} strokeWidth={1.5} /></a></Tip>
        </div>
      </div>
    </header>
  );
}
