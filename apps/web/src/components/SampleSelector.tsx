import { ChevronDown } from "lucide-react";
import type { SampleFixture } from "../samples";

interface SampleSelectorProps {
  samples: SampleFixture[];
  value: string | null;
  onChange: (id: string) => void;
}

export function SampleSelector({ samples, value, onChange }: SampleSelectorProps) {
  return <label className="relative flex items-center gap-2"><span className="sr-only">Sample house</span><select aria-label="Sample house" className="h-8 appearance-none border border-border bg-surface px-3 pr-8 font-mono text-[10px] text-text outline-none focus:border-accent" onChange={(event) => onChange(event.target.value)} value={value ?? ""}><option value="">Untitled house</option>{samples.map((sample) => <option key={sample.id} value={sample.id}>{sample.name}</option>)}</select><ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 text-text-3" size={13} /></label>;
}
