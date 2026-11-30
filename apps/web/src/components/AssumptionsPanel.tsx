import type { Assumptions, ExploredBound } from "@hauntproof/engine";
import { Info } from "lucide-react";

export const A_ORD_TEXT = "A-ORD: cascades processed first-in, first-out at the same instant (our assumption, not documented by Home Assistant).";
export const NO_RUN_NOTE = "Assumptions and bounds appear here after a séance.";

const num = (value: number) => value.toLocaleString("en");

/** Every Assumptions field with its unit (Req 11.2). */
export function assumptionRows(a: Assumptions): Array<[string, string]> {
  return [
    ["Sensor report interval", `${num(a.reportIntervalMs)} ms`],
    ["Sensor deadband", `${num(a.deadbandLux)} lx`],
    ["Default light contribution", `${num(a.defaultLightContributionLux)} lx`],
    ["Ambient lux: dark", `${num(a.ambientLux.dark)} lx`],
    ["Ambient lux: dusk", `${num(a.ambientLux.dusk)} lx`],
    ["Ambient lux: day", `${num(a.ambientLux.day)} lx`],
    ["Ordering", a.ordering],
    ["Cascade bound", `${num(a.cascadeBound)} events at one instant`],
    ["Simulated horizon", `${num(a.horizonMs)} ms per run`],
    ["Environment model", a.environmentEnabled ? "enabled" : "disabled"],
  ];
}

export function boundRows(b: ExploredBound): Array<[string, string]> {
  return [
    ["Sequences explored", num(b.sequences)],
    ["Events per sequence", `≤ ${num(b.maxCommands)}`],
    ["Seeds", b.seeds.join(", ")],
    ["Stopped by the time limit", b.timedOut ? "yes" : "no"],
  ];
}

function Table({ rows, label }: { rows: Array<[string, string]>; label: string }) {
  return (
    <dl aria-label={label} className="divide-y divide-border overflow-hidden rounded-[8px] border border-border bg-bg">
      {rows.map(([name, value]) => (
        <div className="flex items-baseline justify-between gap-4 px-3 py-2.5" key={name}>
          <dt className="text-[12px] text-text-2">{name}</dt>
          <dd className="text-right font-mono text-[12px] tabular-nums text-text">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AssumptionsPanel({ assumptions, bound }: { assumptions: Assumptions | null; bound: ExploredBound | null }) {
  return (
    <div className="flex flex-col gap-6">
      <p className="flex gap-2.5 rounded-[8px] border border-border bg-bg p-3 text-[12px] leading-5 text-text-2">
        <Info aria-hidden="true" className="mt-0.5 shrink-0 text-accent" size={16} strokeWidth={1.5} />
        {assumptions ? "The model and bound used by the latest séance. A result without its bound is only half an explanation." : NO_RUN_NOTE}
      </p>
      <section>
        <h3 className="mb-2 text-[13px] font-semibold text-text">Ordering</h3>
        <p className="text-[13px] leading-5 text-text-2">{A_ORD_TEXT}</p>
      </section>
      {assumptions && (
        <section>
          <h3 className="mb-2 text-[13px] font-semibold text-text">Environment model</h3>
          <Table label="Environment model" rows={assumptionRows(assumptions)} />
          <p className="mt-2 text-[12px] leading-5 text-text-2">Every light that is on counts at full brightness.</p>
        </section>
      )}
      {bound && (
        <section>
          <h3 className="mb-2 text-[13px] font-semibold text-text">Explored bound</h3>
          <Table label="Explored bound" rows={boundRows(bound)} />
        </section>
      )}
    </div>
  );
}
