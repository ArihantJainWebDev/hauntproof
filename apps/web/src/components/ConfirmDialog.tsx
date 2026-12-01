import { useRef } from "react";
import type { ReactNode } from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Modal confirmation on Base UI AlertDialog. Focus starts on Cancel (the
 * non-destructive choice); Base UI traps Tab, cancels on Escape and returns
 * focus to the opener.
 */
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = "Cancel", onConfirm, onCancel }: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      open
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="dialog-backdrop fixed inset-0 z-[60] bg-bg/80" />
        <AlertDialog.Viewport className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <AlertDialog.Popup className="dialog w-full max-w-[440px] rounded-panel border border-border bg-surface p-5 shadow-popover outline-none" initialFocus={cancelRef}>
            <AlertDialog.Title className="text-[16px] font-semibold text-text">{title}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-[13px] leading-5 text-text-2" render={<div />}>{children}</AlertDialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              <AlertDialog.Close className="btn btn-secondary btn-sm" ref={cancelRef}>{cancelLabel}</AlertDialog.Close>
              <button className="btn btn-primary btn-sm" onClick={onConfirm} type="button">{confirmLabel}</button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Viewport>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
