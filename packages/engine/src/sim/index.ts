/**
 * Public surface of the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, "Components and Interfaces".
 *
 * Only the public API is exported here. Internal modules (queue, timers, run table,
 * trigger matchers, conditions, actions, command resolver, store) stay internal.
 *
 * `AOrdFifo` is the default ordering policy. It encodes assumption A-ORD (b) and
 * assumption A-ORD-3, and using it also implies assumption A-ORD-2. None of these is a
 * Home Assistant fact; HA documents no ordering for cascades.
 */

import type { EnvCommand, IR } from "../types";
import { createSimulator } from "./simulator";
import type { ApplyResult, SimulationResult, SimulatorOptions } from "./types";

export { createSimulator } from "./simulator";
export { AOrdFifo } from "./ordering";
export { DEFAULT_CASCADE_BOUND, DEFAULT_HORIZON_MS } from "./types";
export type {
  ApplyResult,
  EnvContext,
  EnvironmentPort,
  OrderingPolicy,
  QuiescentOutcome,
  ReportHandle,
  RunawayOutcome,
  SimError,
  SimSnapshot,
  SimulationResult,
  Simulator,
  SimulatorOptions,
  SimWarning,
} from "./types";

/**
 * Convenience wrapper: create a simulator, apply `commands` in order, and stop at the
 * first error or runaway. The trace from earlier commands is kept intact.
 *
 * - A creation error (`duplicate_automation_id`, `invalid_duration`) is returned as
 *   `last: { ok: false, error }` with an empty trace, no warnings and an empty
 *   `finalState`, because no state is built when creation fails.
 * - An empty command list gives `last: undefined` and the initial states.
 * - `trace` and `warnings` are copies, so the result does not alias the simulator's
 *   internal append-only arrays.
 *
 * Never throws; expected failures are returned as values.
 */
export function simulate(
  ir: IR,
  commands: readonly EnvCommand[],
  options: SimulatorOptions,
): SimulationResult {
  const created = createSimulator(ir, options);
  if (!created.ok) {
    return { trace: [], warnings: [], last: { ok: false, error: created.error }, finalState: {} };
  }
  const sim = created.sim;
  let last: ApplyResult | undefined;
  for (const command of commands) {
    last = sim.apply(command);
    if (!last.ok || last.outcome.kind === "runaway") break;
  }
  return {
    trace: sim.trace.slice(),
    warnings: sim.warnings.slice(),
    last,
    finalState: sim.snapshot().states,
  };
}
