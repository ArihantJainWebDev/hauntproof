import type { ReactNode } from "react";
import { Drawer as BaseDrawer } from "@base-ui/react/drawer";
import { X } from "lucide-react";

interface DrawerProps {
  title: string;
  eyebrow: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  side?: "left" | "right";
  /** Element to focus on open instead of the close button. */
  initialFocus?: () => HTMLElement | null;
}

/**
 * Modal side sheet on Base UI Drawer (pick-ui-library: drawers). Base UI owns
 * the focus trap, Escape, outside press, scroll lock, swipe-to-dismiss and
 * focus return. The parent mounts it to open it and unmounts it in `onClose`.
 */
export function Drawer({ title, eyebrow, onClose, children, wide = false, side = "right", initialFocus }: DrawerProps) {
  const fromLeft = side === "left";
  return (
    <BaseDrawer.Root
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      swipeDirection={fromLeft ? "left" : "right"}
    >
      <BaseDrawer.Portal>
        <BaseDrawer.Backdrop className="sheet-backdrop fixed inset-0 z-50 bg-bg/75" />
        <BaseDrawer.Viewport className={`fixed inset-0 z-50 flex items-stretch ${fromLeft ? "justify-start" : "justify-end"}`}>
          <BaseDrawer.Popup
            className={`sheet flex h-full w-full flex-col border-border bg-surface shadow-popover outline-none ${fromLeft ? "sheet-left border-r" : "sheet-right border-l"} ${wide ? "max-w-[600px]" : "max-w-[460px]"}`}
            initialFocus={initialFocus ? () => initialFocus() ?? true : true}
          >
            <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
              <div className="min-w-0">
                <p className="eyebrow">{eyebrow}</p>
                <BaseDrawer.Title className="mt-1 text-[18px] font-semibold tracking-[-0.01em] text-text">{title}</BaseDrawer.Title>
              </div>
              <BaseDrawer.Close aria-label="Close" className="btn btn-ghost btn-sm btn-icon"><X aria-hidden="true" size={16} strokeWidth={1.5} /></BaseDrawer.Close>
            </div>
            <BaseDrawer.Content className="flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">{children}</BaseDrawer.Content>
          </BaseDrawer.Popup>
        </BaseDrawer.Viewport>
      </BaseDrawer.Portal>
    </BaseDrawer.Root>
  );
}
