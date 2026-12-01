import { Dialog } from "@base-ui/react/dialog";
import { Command } from "cmdk";
import { CornerDownLeft, Search } from "lucide-react";
import type { PaletteGroup } from "./CommandPalette";

interface CommandMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: PaletteGroup[];
}

/**
 * The palette body: cmdk's filterable list inside a Base UI dialog. cmdk's own
 * `Command.Dialog` is not used because it brings Radix's scroll lock, which
 * injects an inline <style> the CSP blocks. Loaded lazily by CommandPalette.
 */
export default function CommandMenu({ open, onOpenChange, groups }: CommandMenuProps) {
  const run = (action: () => void) => {
    onOpenChange(false);
    // Let the dialog close and return focus before the command moves it elsewhere.
    window.setTimeout(action, 0);
  };
  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-[80] bg-bg/70" />
        <Dialog.Viewport className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[12vh]">
          <Dialog.Popup className="dialog w-full max-w-[600px] overflow-hidden rounded-panel border border-border bg-surface shadow-popover outline-none">
            <Dialog.Title className="sr-only">Command menu</Dialog.Title>
            <Command className="cmdk" label="Command menu" loop>
              <div className="flex items-center gap-3 border-b border-border px-4">
                <Search aria-hidden="true" className="shrink-0 text-text-2" size={16} strokeWidth={1.5} />
                <Command.Input autoFocus className="h-12 w-full bg-transparent text-[14px] text-text outline-none placeholder:text-text-2" placeholder="Type a command or search…" />
                <kbd className="kbd">Esc</kbd>
              </div>
              <Command.List className="cmdk-list max-h-[min(420px,60vh)] overflow-y-auto overscroll-contain p-2">
                <Command.Empty className="px-3 py-8 text-center text-[13px] text-text-2">Nothing matches. The house keeps its secrets.</Command.Empty>
                {groups.filter((group) => group.commands.length > 0).map((group) => (
                  <Command.Group className="cmdk-group" heading={group.heading} key={group.heading}>
                    {group.commands.map(({ id, label, keywords, Icon, hint, disabled, run: action }) => (
                      <Command.Item
                        className="group flex h-10 cursor-default items-center gap-3 rounded-control px-3 text-[13px] text-text-2 outline-none select-none data-[disabled=true]:opacity-45 data-[selected=true]:bg-surface-2 data-[selected=true]:text-text"
                        disabled={disabled}
                        key={id}
                        keywords={keywords}
                        onSelect={() => run(action)}
                        value={`${group.heading} ${label}`}
                      >
                        <Icon aria-hidden="true" className="shrink-0" size={16} strokeWidth={1.5} />
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                        {hint && <span className="font-mono text-[11px] text-text-2 group-data-[selected=true]:text-text">{hint}</span>}
                        <CornerDownLeft aria-hidden="true" className="hidden shrink-0 text-text-2 group-data-[selected=true]:block" size={14} strokeWidth={1.5} />
                      </Command.Item>
                    ))}
                  </Command.Group>
                ))}
              </Command.List>
              <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2 text-[11px] text-text-2">
                <span className="flex items-center gap-1.5"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> to move <kbd className="kbd ml-2">↵</kbd> to run</span>
                <span>Runs in your browser</span>
              </div>
            </Command>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
