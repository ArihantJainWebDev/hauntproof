import { Toaster as SonnerToaster, toast as sonnerToast } from "sonner";
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import type { Theme } from "./ThemeToggle";

/**
 * Toasts on Sonner (pick-ui-library: toasts). Unstyled, so every colour comes
 * from our tokens; the structural rules live in styles/toast.css because the
 * CSP blocks Sonner's injected stylesheet. Toasts confirm an action or report
 * an error with a next step; they never carry the only copy of a result.
 */
export function Toaster({ theme }: { theme: Theme }) {
  return (
    <SonnerToaster
      gap={8}
      icons={{
        success: <CircleCheck aria-hidden="true" className="text-ok" size={16} strokeWidth={1.5} />,
        info: <Info aria-hidden="true" className="text-accent" size={16} strokeWidth={1.5} />,
        error: <CircleAlert aria-hidden="true" className="text-ghost" size={16} strokeWidth={1.5} />,
      }}
      offset={16}
      position="bottom-right"
      theme={theme === "daylight" ? "light" : "dark"}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: "toast flex w-[356px] max-w-[calc(100vw-32px)] items-start gap-3 rounded-panel border border-border bg-surface px-4 py-3 text-text shadow-popover",
          icon: "mt-0.5 shrink-0",
          content: "flex min-w-0 flex-1 flex-col gap-0.5",
          title: "text-[13px] font-medium leading-5 text-text",
          description: "text-[12px] leading-[18px] text-text-2",
          actionButton: "btn btn-secondary btn-sm ml-2 self-center",
          cancelButton: "btn btn-ghost btn-sm self-center",
          closeButton: "order-last -mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-text-2 hover:bg-surface-2 hover:text-text",
          error: "border-ghost/50",
          success: "border-ok/40",
        },
      }}
      visibleToasts={3}
    />
  );
}

export const toast = {
  success: (title: string, description?: string) => sonnerToast.success(title, { description }),
  info: (title: string, description?: string) => sonnerToast.info(title, { description }),
  /** An error with one next step, e.g. Retry. Stays until dismissed or acted on. */
  error: (title: string, description: string, action?: { label: string; onClick: () => void }) =>
    sonnerToast.error(title, { description, duration: Number.POSITIVE_INFINITY, closeButton: true, ...(action ? { action } : {}) }),
};
