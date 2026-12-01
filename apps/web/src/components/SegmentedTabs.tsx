import { Tabs } from "@base-ui/react/tabs";
import clsx from "clsx";

interface SegmentedTabsProps<T extends string> {
  label: string;
  tabs: ReadonlyArray<{ id: T; label: string }>;
  /** Builds the element id of a tab, so callers can move focus to it. */
  tabId?: (id: T) => string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Segmented tab list on Base UI Tabs: roving focus, arrow keys, Home/End and
 * a sliding indicator. Use inside `<Tabs.Root value onValueChange>`, with a
 * `<Tabs.Panel value>` for each tab.
 */
export function SegmentedTabs<T extends string>({ label, tabs, tabId, size = "md", className }: SegmentedTabsProps<T>) {
  return (
    <Tabs.List activateOnFocus aria-label={label} className={clsx("segmented relative flex rounded-control border border-border bg-bg p-0.5", className)}>
      {tabs.map(({ id, label: text }) => (
        <Tabs.Tab
          className={clsx(
            "relative z-[1] flex-1 rounded-[4px] px-3 font-medium text-text-2 transition-colors duration-[120ms] hover:text-text data-[active]:text-text",
            size === "sm" ? "h-8 text-[13px]" : "h-9 text-[13px]",
          )}
          id={tabId?.(id)}
          key={id}
          value={id}
        >
          {text}
        </Tabs.Tab>
      ))}
      <Tabs.Indicator className="segmented-indicator absolute z-0 rounded-[4px] border border-border bg-surface-2" />
    </Tabs.List>
  );
}

export { Tabs };
