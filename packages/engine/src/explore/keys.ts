/**
 * Violation keys (X-09; Requirement 4.1).
 *
 * `Violation` has no entity field, so the key's entity comes from the monitor or the
 * trace:
 *
 * | Source               | monitorKey     | entity                                   |
 * |----------------------|----------------|------------------------------------------|
 * | runner, Stability    | spec:<i>       | monitor.entityId                         |
 * | runner, Invariant    | spec:<i>       | monitor.forbidden.entityId               |
 * | runner, Response     | spec:<i>       | monitor.required.entityId                |
 * | runner, oscillation  | oscillation    | trace[stepIndex].effect.entityId         |
 * | loop                 | loop           | the loop check's entity                  |
 * | runaway              | runaway        | sorted involvedAutomationIds, ","-joined |
 *
 * `<i>` is the monitor's index in the input Monitor[], found by reference (D-5).
 */

import type { Monitor, TraceStep, Violation } from "../types";
import type { ViolationKey } from "./types";

export type ViolationSource = "runner" | "loop" | "runaway";

export interface KeyExtra {
  /** Required for source "loop". */
  loopEntity?: string;
  /** Required for source "runaway". */
  runawayIds?: readonly string[];
}

/** The key's entity; "" when it cannot be determined (an engine defect, never expected). */
export function entityOf(
  v: Violation,
  source: ViolationSource,
  trace: readonly TraceStep[],
  extra: KeyExtra = {},
): string {
  if (source === "loop") return extra.loopEntity ?? "";
  if (source === "runaway") return [...(extra.runawayIds ?? [])].sort().join(",");
  const m = v.monitor;
  if (m === "oscillation") return trace[v.stepIndex]?.effect?.entityId ?? "";
  if (m === "runaway_loop") return [...(extra.runawayIds ?? [])].sort().join(",");
  switch (m.kind) {
    case "Stability":
      return m.entityId;
    case "Invariant":
      return m.forbidden.entityId;
    case "Response":
      return m.required.entityId;
  }
}

export function violationKey(
  v: Violation,
  source: ViolationSource,
  trace: readonly TraceStep[],
  monitors: readonly Monitor[],
  extra: KeyExtra = {},
): ViolationKey {
  const entity = entityOf(v, source, trace, extra);
  if (source === "loop") return { monitorKey: "loop", entity };
  if (source === "runaway") return { monitorKey: "runaway", entity };
  const m = v.monitor;
  if (m === "oscillation") return { monitorKey: "oscillation", entity };
  if (m === "runaway_loop") return { monitorKey: "runaway", entity };
  return { monitorKey: `spec:${monitors.indexOf(m)}`, entity };
}

export function keyString(k: ViolationKey): string {
  return `${k.monitorKey}@${k.entity}`;
}
