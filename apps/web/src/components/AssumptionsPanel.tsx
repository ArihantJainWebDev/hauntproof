import { Info } from "lucide-react";

const ENVIRONMENT: Array<[string, string]> = [
  ["Sensor report interval", "2,000 ms"],
  ["Sensor deadband", "5 lx"],
  ["Default light contribution", "350 lx"],
  ["Ambient lux: dark · dusk · day", "5 · 80 · 600 lx"],
  ["Light brightness", "every light that is on counts at full brightness"],
];

const BOUND: Array<[string, string]> = [
  ["Sequences", "300"],
  ["Events per sequence", "≤ 20"],
  ["Timeout", "8 s"],
  ["Seed", "42"],
  ["Simulated horizon", "24 h per run"],
];

function Table({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="divide-y divide-border overflow-hidden rounded-[8px] border border-border bg-bg">
      {rows.map(([label, value]) => (
        <div className="flex items-baseline justify-between gap-4 px-3 py-2.5" key={label}>
          <dt className="text-[12px] text-text-2">{label}</dt>
          <dd className="text-right font-mono text-[12px] tabular-nums text-text">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AssumptionsPanel() {
  return (
    <div className="flex flex-col gap-6">
      <p className="flex gap-2.5 rounded-[8px] border border-border bg-bg p-3 text-[12px] leading-5 text-text-2">
        <Info aria-hidden="true" className="mt-0.5 shrink-0 text-accent" size={15} strokeWidth={1.5} />
        These are the defaults a séance uses. A result without its bound is only half an explanation.
      </p>
      <section>
        <h3 className="mb-2 text-[13px] font-semibold text-text">Ordering</h3>
        <p className="text-[13px] leading-5 text-text-2"><span className="font-mono text-text">A-ORD</span>: cascades processed first-in, first-out at the same instant (our assumption, not documented by Home Assistant).</p>
      </section>
      <section>
        <h3 className="mb-2 text-[13px] font-semibold text-text">Environment model</h3>
        <Table rows={ENVIRONMENT} />
      </section>
      <section>
        <h3 className="mb-2 text-[13px] font-semibold text-text">Explored bound</h3>
        <Table rows={BOUND} />
      </section>
    </div>
  );
}
