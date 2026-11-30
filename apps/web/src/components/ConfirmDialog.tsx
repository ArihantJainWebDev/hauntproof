import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Modal confirmation. Focus starts on Cancel (the non-destructive choice), Tab
 * stays inside, Escape cancels, and focus returns to the opener on close.
 */
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = "Cancel", onConfirm, onCancel }: ConfirmDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancelRef.current();
      }
      if (event.key === "Tab") {
        const first = cancelRef.current;
        const last = confirmRef.current;
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-bg/80 p-4" role="presentation">
      <div aria-describedby={bodyId} aria-labelledby={titleId} aria-modal="true" className="w-full max-w-[420px] rounded-panel border border-border bg-surface p-5 shadow-popover" role="alertdialog">
        <h2 className="text-[16px] font-semibold text-text" id={titleId}>{title}</h2>
        <div className="mt-2 text-[13px] leading-5 text-text-2" id={bodyId}>{children}</div>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn btn-secondary btn-sm" onClick={onCancel} ref={cancelRef} type="button">{cancelLabel}</button>
          <button className="btn btn-primary btn-sm" onClick={onConfirm} ref={confirmRef} type="button">{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
