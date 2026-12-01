import type { ReactElement } from "react";
import { Tooltip } from "@base-ui/react/tooltip";

/**
 * Hover and focus hint on Base UI Tooltip, for icon-only controls. The hint
 * repeats the control's accessible name (plus a shortcut, if any); it never
 * carries information found nowhere else (05 §4). Disabled on touch by Base UI.
 */
export function Tip({ label, shortcut, children }: { label: string; shortcut?: string; children: ReactElement<Record<string, unknown>> }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner className="z-[90]" sideOffset={8}>
          <Tooltip.Popup className="popover flex items-center gap-2 rounded-control border border-border bg-surface-2 px-2 py-1 text-[12px] text-text shadow-popover">
            {label}
            {shortcut && <kbd className="kbd">{shortcut}</kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
