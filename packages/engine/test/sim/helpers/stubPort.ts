/**
 * A scripted, deterministic stub `EnvironmentPort` for simulator tests.
 * Source: .kiro/specs/temporal-simulator/tasks.md, task 8.1, and the design's
 * "M3 stub port for tests" example.
 *
 * It stands in for the M3 environment model and has no physics: no light
 * contribution, no report interval, no deadband. It does exactly two things:
 * - On `SetAmbient`, it schedules one sensor report per lux sensor of the area (from
 *   the layout) at `ctx.now`, with the fixed lux value of the level.
 * - On its first hook call (the first dequeued `EnvCommand` or `StateChanged`), it
 *   schedules every scripted report at its absolute time. An `at` earlier than that
 *   moment is clamped to `now` by the simulator. A test therefore applies one
 *   non-`Advance` command before the scripted times it wants to observe.
 *
 * Every hook call is recorded in `calls`, every scheduled report in `scheduled`.
 * Create a fresh stub per simulator: the stub keeps per-run state.
 */

import type { AmbientLevel, EnvCommand, Layout, TimeMs } from "../../../src/types";
import type { EnvContext, EnvironmentPort, ReportHandle } from "../../../src/sim/types";

/** Ambient lux per level. Same values as the Assumptions defaults (03 §3.3). */
export const STUB_AMBIENT_LUX: Readonly<Record<AmbientLevel, number>> = { dark: 5, dusk: 80, day: 600 };

export interface ScriptedReport {
  /** Absolute virtual time in ms. */
  at: TimeMs;
  entityId: string;
  value: number;
}

export interface StubPortScript {
  /** Used to find the lux sensors of an area for `SetAmbient`. */
  layout?: Layout;
  /** Overrides `STUB_AMBIENT_LUX`. */
  ambientLux?: Readonly<Record<AmbientLevel, number>>;
  /** Scheduled in list order on the first hook call. */
  reports?: readonly ScriptedReport[];
}

export interface StubPortCall {
  hook: "onStateChanged" | "onEnvCommand";
  now: TimeMs;
  /** The change (`entityId old->new`) or the command kind. */
  detail: string;
}

export interface ScheduledReport extends ScriptedReport {
  /** Time requested by the stub, before the simulator's clamp to `now`. */
  requestedAt: TimeMs;
  handle: ReportHandle;
}

export interface StubPort {
  port: EnvironmentPort;
  readonly calls: readonly StubPortCall[];
  readonly scheduled: readonly ScheduledReport[];
}

function describeCommand(command: EnvCommand): string {
  return command.kind === "SetAmbient" ? `SetAmbient ${command.area} ${command.level}` : command.kind;
}

export function createStubPort(script: StubPortScript = {}): StubPort {
  const ambient = script.ambientLux ?? STUB_AMBIENT_LUX;
  const calls: StubPortCall[] = [];
  const scheduled: ScheduledReport[] = [];
  let scriptScheduled = false;

  function schedule(ctx: EnvContext, at: TimeMs, entityId: string, value: number): void {
    const handle = ctx.scheduleSensorReport(at, entityId, value);
    scheduled.push({ at: at >= ctx.now ? at : ctx.now, requestedAt: at, entityId, value, handle });
  }

  function scheduleScriptOnce(ctx: EnvContext): void {
    if (scriptScheduled) return;
    scriptScheduled = true;
    for (const r of script.reports ?? []) schedule(ctx, r.at, r.entityId, r.value);
  }

  const port: EnvironmentPort = {
    onStateChanged(change, ctx) {
      calls.push({ hook: "onStateChanged", now: ctx.now, detail: `${change.entityId} ${change.old}->${change.new}` });
      scheduleScriptOnce(ctx);
    },
    onEnvCommand(command, ctx) {
      calls.push({ hook: "onEnvCommand", now: ctx.now, detail: describeCommand(command) });
      scheduleScriptOnce(ctx);
      if (command.kind !== "SetAmbient") return;
      const area = script.layout?.areas.find((a) => a.id === command.area);
      for (const sensor of area?.luxSensors ?? []) schedule(ctx, ctx.now, sensor, ambient[command.level]);
    },
  };

  return { port, calls, scheduled };
}
