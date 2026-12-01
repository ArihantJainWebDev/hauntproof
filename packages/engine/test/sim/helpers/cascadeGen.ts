/**
 * Generator for cascade-bound properties: random pairs of automations that write each
 * other's triggers, a random cascade bound and a random command list.
 * Source: .kiro/specs/temporal-simulator/design.md, "Property 6" and "Property 7", and
 * tasks.md, tasks 13.1 and 13.2 (13.2 reuses this generator).
 *
 * Automation 0 is triggered by entity A and writes entity B; automation 1 is triggered
 * by B and writes A. Depending on the drawn `to`/`from` filters, services, delays, `for:`
 * values and modes, the pair either settles or loops. A loop with no delay and no `for:`
 * stays at one instant and reaches the cascade bound (R-30). So does a loop whose only
 * delays and `for:` values are 0, because a `delay: 0` continues inline (R-18) and a
 * `for: 0` behaves as no `for:` (R-42). Other loops spread over time.
 *
 * All durations are finite and non-negative, so `invalid_duration` never occurs. The
 * commands only use `ManualToggle` (no layout needed) and `Advance`, so every command is
 * valid and `apply` returns an error only after a runaway halt.
 */

import fc from "fast-check";
import type { Action, Automation, AutomationMode, EnvCommand, IR, StateTrigger } from "../../../src/types";

export const CASCADE_ENTITY_A = "light.cascade_a";
export const CASCADE_ENTITY_B = "switch.cascade_b";

export interface CascadePairCase {
  ir: IR;
  /** Passed to `createSimulator` through `bounds.cascadeBound`. */
  cascadeBound: number;
  commands: EnvCommand[];
  /** `[A, B]`: automation 0 triggers on A and writes B; automation 1 the reverse. */
  entities: readonly [string, string];
}

const modeArb: fc.Arbitrary<AutomationMode> = fc.constantFrom("single", "restart", "queued", "parallel");

/** Optional `to`/`from` filters; no filter matches every change (R-06). */
const filterArb: fc.Arbitrary<string[] | undefined> = fc.constantFrom(undefined, ["on"], ["off"]);

/** Mostly no `for:`, so zero-delay loops are common; `for: 0` behaves as no `for:` (R-42). */
const forArb: fc.Arbitrary<number | undefined> = fc.constantFrom(undefined, undefined, undefined, 0, 1_000);

/** Mostly no delay; `delay: 0` continues inline (R-18). */
const delayArb: fc.Arbitrary<number | undefined> = fc.constantFrom(undefined, undefined, 0, 2_000);

const serviceArb: fc.Arbitrary<"turn_on" | "turn_off" | "toggle"> = fc.constantFrom("turn_on", "turn_off", "toggle");

function domainOf(entityId: string): string {
  return entityId.slice(0, entityId.indexOf("."));
}

/**
 * Half of the drawn automations are loop-shaped (no filter, no `for:`, no delay,
 * `toggle`), so a quarter of the pairs form a zero-delay loop and reach the bound; the
 * rest are fully random and may settle or loop.
 */
function automationArb(id: string, triggerEntity: string, writtenEntity: string): fc.Arbitrary<Automation> {
  const loopShaped: fc.Arbitrary<Automation> = modeArb.map((mode) => ({
    id,
    mode,
    triggers: [{ kind: "state", entityIds: [triggerEntity] }],
    conditions: [],
    actions: [{ kind: "service", service: `${domainOf(writtenEntity)}.toggle`, entityIds: [writtenEntity] }],
  }));
  return fc.oneof(loopShaped, randomAutomationArb(id, triggerEntity, writtenEntity));
}

function randomAutomationArb(id: string, triggerEntity: string, writtenEntity: string): fc.Arbitrary<Automation> {
  return fc
    .record({ mode: modeArb, to: filterArb, from: filterArb, forMs: forArb, delay: delayArb, service: serviceArb })
    .map(({ mode, to, from, forMs, delay, service }) => {
      const trigger: StateTrigger = { kind: "state", entityIds: [triggerEntity] };
      if (to !== undefined) trigger.to = to;
      if (from !== undefined) trigger.from = from;
      if (forMs !== undefined) trigger.for = forMs;
      const actions: Action[] = [];
      if (delay !== undefined) actions.push({ kind: "delay", duration: delay });
      actions.push({ kind: "service", service: `${domainOf(writtenEntity)}.${service}`, entityIds: [writtenEntity] });
      return { id, mode, triggers: [trigger], conditions: [], actions };
    });
}

/** Explorer `Advance` set plus 0 (R-30: `Advance(0)` keeps the per-instant count). */
const advanceArb: fc.Arbitrary<EnvCommand> = fc
  .constantFrom<number | "to_next_timer">(0, 1_000, 5_000, 30_000, 120_000, 600_000, "to_next_timer")
  .map((deltaMs) => ({ kind: "Advance", deltaMs }));

const commandArb: fc.Arbitrary<EnvCommand> = fc.oneof(
  fc.constantFrom<EnvCommand>(
    { kind: "ManualToggle", light: CASCADE_ENTITY_A },
    { kind: "ManualToggle", light: CASCADE_ENTITY_B },
  ),
  advanceArb,
);

/** Mostly small bounds, which are reached quickly; the default 1,000 is also drawn. */
const cascadeBoundArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 40 }) },
  { weight: 1, arbitrary: fc.constant(1_000) },
);

export function cascadePairArb(): fc.Arbitrary<CascadePairCase> {
  return fc
    .record({
      first: automationArb("cascade_a_writes_b", CASCADE_ENTITY_A, CASCADE_ENTITY_B),
      second: automationArb("cascade_b_writes_a", CASCADE_ENTITY_B, CASCADE_ENTITY_A),
      cascadeBound: cascadeBoundArb,
      commands: fc.array(commandArb, { minLength: 1, maxLength: 12 }),
    })
    .map(({ first, second, cascadeBound, commands }) => ({
      ir: {
        automations: [first, second],
        coverage: { supported: 0, total: 0, unsupported: [] },
        diagnostics: [],
      },
      cascadeBound,
      commands,
      entities: [CASCADE_ENTITY_A, CASCADE_ENTITY_B] as const,
    }));
}
