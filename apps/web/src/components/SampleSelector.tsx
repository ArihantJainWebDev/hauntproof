import { Select } from "@base-ui/react/select";
import { Check, ChevronsUpDown, House } from "lucide-react";
import type { SampleFixture } from "../samples";

interface SampleSelectorProps {
  samples: SampleFixture[];
  value: string | null;
  onChange: (id: string) => void;
}

export const UNTITLED_HOUSE = "Untitled house";

/** House picker on Base UI Select. "" stands for an untitled house (no sample). */
export function SampleSelector({ samples, value, onChange }: SampleSelectorProps) {
  const items = [{ value: "", label: UNTITLED_HOUSE }, ...samples.map((sample) => ({ value: sample.id, label: sample.name }))];
  return (
    <Select.Root items={items} onValueChange={(next) => onChange(typeof next === "string" ? next : "")} value={value ?? ""}>
      <Select.Trigger aria-label="House" className="flex h-8 min-w-[9.5rem] max-w-[14rem] shrink items-center gap-2 rounded-control border border-border bg-surface pl-2.5 pr-2 text-[13px] text-text transition-colors duration-[120ms] hover:border-text-3 data-[popup-open]:border-text-3">
        <House aria-hidden="true" className="shrink-0 text-text-2" size={16} strokeWidth={1.5} />
        <Select.Value className="min-w-0 flex-1 truncate text-left" />
        <Select.Icon className="shrink-0 text-text-2"><ChevronsUpDown aria-hidden="true" size={16} strokeWidth={1.5} /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner alignItemWithTrigger={false} className="z-[65] outline-none" sideOffset={6}>
          <Select.Popup className="popover min-w-[var(--anchor-width)] overflow-hidden rounded-control border border-border bg-surface p-1 shadow-popover outline-none">
            <Select.List>
              {items.map((item) => (
                <Select.Item
                  className="grid cursor-default grid-cols-[16px_1fr] items-center gap-2 rounded-[4px] py-1.5 pl-2 pr-3 text-[13px] text-text outline-none select-none data-[highlighted]:bg-surface-2"
                  key={item.value || "untitled"}
                  value={item.value}
                >
                  <Select.ItemIndicator className="text-accent"><Check aria-hidden="true" size={16} strokeWidth={1.5} /></Select.ItemIndicator>
                  <Select.ItemText className="col-start-2">{item.label}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
