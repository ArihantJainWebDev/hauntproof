/**
 * Initial states and the input check (Requirements 1.2, 1.4 to 1.6; A-02, A-03; D-3).
 *
 * The Initial_States come from a fresh simulator's `snapshot().states` before any
 * command, the same contract the monitor runner and the environment-model
 * reconstruction use. The stored trace is then reproduced with `simulate` and the same
 * seed, layout, bounds, initial states and a fresh environment model, as the explorer
 * ran it (explorer X-06). A difference means the inputs do not belong to the trace.
 */

import { createEnvironmentModel } from "../env";
import { createSimulator, simulate } from "../sim";
import type { SimulatorOptions } from "../sim";
import type { TraceStep } from "../types";
import type { AnnotateError, AnnotateInput } from "./types";

export type SetupResult = { ok: true; initialStates: Record<string, string> } | { ok: false; error: AnnotateError };

const hasOwn = Object.prototype.hasOwnProperty;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Structural equality of JSON-like data. An absent field and a field set to
 * `undefined` are equal, so a trace that went through JSON compares equal to the
 * original (D-3).
 */
export function deepEqualData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!deepEqualData(a[i], b[i])) return false;
    return true;
  }
  if (isPlainObject(a)) {
    if (!isPlainObject(b)) return false;
    const keys = new Set<string>();
    for (const k of Object.keys(a)) if (a[k] !== undefined) keys.add(k);
    for (const k of Object.keys(b)) if (b[k] !== undefined) keys.add(k);
    for (const k of keys) {
      if (!hasOwn.call(a, k) || !hasOwn.call(b, k)) return false;
      if (!deepEqualData(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

/** Index of the first step that differs, or undefined when both traces are equal. */
export function firstDifference(stored: readonly TraceStep[], replayed: readonly TraceStep[]): number | undefined {
  const n = Math.min(stored.length, replayed.length);
  for (let i = 0; i < n; i += 1) if (!deepEqualData(stored[i], replayed[i])) return i;
  return stored.length === replayed.length ? undefined : n;
}

/** Copies a state record into a plain object with own properties only. */
export function plainStates(states: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(states));
}

export function setup(input: AnnotateInput): SetupResult {
  const { ir, layout, counterexample: cx } = input;
  const assumptions = cx.assumptions;
  const first = createEnvironmentModel(layout, assumptions);
  if (!first.ok) return { ok: false, error: { code: "environment_rejected", error: first.error } };
  const options: SimulatorOptions = {
    seed: cx.seed,
    layout,
    bounds: { cascadeBound: assumptions.cascadeBound, horizonMs: assumptions.horizonMs },
    ...(input.initialStates !== undefined ? { initialStates: { ...input.initialStates } } : {}),
  };
  const created = createSimulator(ir, options);
  if (!created.ok) return { ok: false, error: { code: "simulator_rejected", error: created.error } };
  const initialStates = plainStates(created.sim.snapshot().states);
  const replayed = simulate(ir, cx.commands, { ...options, environment: first.model });
  const d = firstDifference(cx.trace, replayed.trace);
  if (d !== undefined) {
    return {
      ok: false,
      error: { code: "trace_mismatch", firstDifferentIndex: d, storedLength: cx.trace.length, replayedLength: replayed.trace.length },
    };
  }
  return { ok: true, initialStates };
}
