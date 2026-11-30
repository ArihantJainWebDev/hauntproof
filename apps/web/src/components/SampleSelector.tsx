import { ChevronDown } from "lucide-react";
import type { SampleFixture } from "../samples";

interface SampleSelectorProps {
  samples: SampleFixture[];
  value: string | null;
  onChange: (id: string) => void;
}

export function SampleSelector({ samples, value, onChange }: SampleSelectorProps) {
  return (
    <label className="relative flex min-w-[8.5rem] shrink items-center">
      <span className="sr-only">House</span>
      <select className="h-8 w-full min-w-0 cursor-pointer appearance-none truncate rounded-control border border-border bg-surface pl-3 pr-8 text-[13px] text-text outline-none transition-colors duration-[120ms] hover:border-text-3" onChange={(event) => onChange(event.target.value)} value={value ?? ""}>
        <option value="">Untitled house</option>
        {samples.map((sample) => <option key={sample.id} value={sample.id}>{sample.name}</option>)}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 text-text-2" size={16} strokeWidth={1.5} />
    </label>
  );
}
