/**
 * Mode decision and run table for the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, "Run" and
 * "Fire: conditions, then mode (R-12, R-14 to R-17)".
 *
 * - `effectiveMode`: `queued` and `parallel` are simulated as `single`. This is
 *   assumption R-19 (a P0 approximation, not Home Assistant behaviour); the parser
 *   already flags such automations with `modeApproximated`.
 * - `decideFire`: conditions are checked before the mode (R-14, read from HA source
 *   at commit e8ded26 and still to be checked against real HA by S2 and S5). A failing
 *   condition is `skipped_conditions_failed` under every mode, never
 *   `ignored_already_running`, and under `restart` it leaves the live run alone.
 *   `single` with a live run is `ignored_already_running` (R-15). `restart` with a
 *   live run is `restarted` (R-16); stopping the old run and removing its delay timer
 *   is done by the caller (`handleFire` in sim/simulator.ts) through the timer
 *   registry and `RunTable.remove`.
 * - `RunTable`: `Map<automationIndex, Run>` holding live runs only, so it holds at
 *   most one run per automation (PB-5). `start` refuses to start a second run for an
 *   automation that has a live one and returns `undefined`; the caller treats that
 *   as an engine defect. Run ids come from one counter per table (one table per
 *   simulator), starting at 1, so ids in traces are reproducible. `list` returns live
 *   runs by ascending automation index, for `snapshot().activeRuns`.
 *
 * Pure: no DOM, no network, no clock, no randomness, no try/catch, no sorting.
 */

import type { Automation, CausalLink } from "../types";
import type { EffectiveMode, Run } from "./types";

/** The four outcomes of one trigger firing, as recorded on the automation step. */
export type FireOutcome = CausalLink["runOutcome"];

/** Mode the simulator executes. `queued` and `parallel` map to `single` (assumption R-19). */
export function effectiveMode(automation: Pick<Automation, "mode">): EffectiveMode {
  switch (automation.mode) {
    case "restart":
      return "restart";
    case "single":
    case "queued":
    case "parallel":
      return "single";
  }
}

/**
 * Outcome of a trigger firing. Conditions first, then the mode (R-14):
 * - conditions failed: `skipped_conditions_failed`, whatever the mode or live run;
 * - no live run: `started`;
 * - live run under `single`: `ignored_already_running` (R-15);
 * - live run under `restart`: `restarted` (R-16).
 */
export function decideFire(conditionsPassed: boolean, hasLiveRun: boolean, mode: EffectiveMode): FireOutcome {
  if (!conditionsPassed) return "skipped_conditions_failed";
  if (!hasLiveRun) return "started";
  return mode === "single" ? "ignored_already_running" : "restarted";
}

export interface RunTable {
  /** The live run of automation `automationIndex`, if any. */
  live(automationIndex: number): Run | undefined;
  /**
   * Starts a new run with the next run id, `actionIndex` 0 and status `running`.
   * Returns `undefined` and changes nothing when the automation already has a live
   * run (PB-5); the caller must remove the old run first.
   */
  start(automationIndex: number, link: CausalLink, automationStep: number): Run | undefined;
  /** Removes the live run of `automationIndex` and returns it. Its status is left to the caller. */
  remove(automationIndex: number): Run | undefined;
  /** The live run with id `runId`, if any. A removed run is not found. */
  byId(runId: number): Run | undefined;
  /**
   * Live runs in ascending automation index order, at most one per automation.
   * Loops `i = 0 .. automationCount - 1` and yields the live run of `i` when present.
   * The map's insertion order is not used: after a restart (remove, then start) of a
   * lower-index automation its run would come last. No sorting (ordering lives only
   * in sim/ordering.ts). Precondition: every index passed to `start` is `< automationCount`.
   */
  list(automationCount: number): Run[];
}

export function createRunTable(): RunTable {
  const byAutomation = new Map<number, Run>();
  const byRunId = new Map<number, Run>();
  let nextRunId = 1;

  return {
    live(automationIndex) {
      return byAutomation.get(automationIndex);
    },

    start(automationIndex, link, automationStep) {
      if (byAutomation.has(automationIndex)) return undefined;
      const run: Run = {
        runId: nextRunId++,
        automationIndex,
        actionIndex: 0,
        status: "running",
        link,
        automationStep,
      };
      byAutomation.set(automationIndex, run);
      byRunId.set(run.runId, run);
      return run;
    },

    remove(automationIndex) {
      const run = byAutomation.get(automationIndex);
      if (run === undefined) return undefined;
      byAutomation.delete(automationIndex);
      byRunId.delete(run.runId);
      return run;
    },

    byId(runId) {
      return byRunId.get(runId);
    },

    list(automationCount) {
      const out: Run[] = [];
      for (let i = 0; i < automationCount; i += 1) {
        const run = byAutomation.get(i);
        if (run !== undefined) out.push(run);
      }
      return out;
    },
  };
}
