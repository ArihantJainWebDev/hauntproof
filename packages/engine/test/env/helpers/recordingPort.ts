/**
 * Recording wrapper for an EnvironmentModel (task 4.2).
 *
 * Passes a proxy EnvContext to the model that forwards every call unchanged and logs
 * each schedule and cancel call, in call order, with what Properties 6 to 8 need: the
 * hook and what triggered it, every layout light's state and each Area's ambient level
 * at the moment of the call, and the sensor's state (its Reported_Value source).
 *
 * The wrapper keeps the model's hook set: a disabled model (no hooks) gives a port with
 * no hooks, so wrapping never changes what the simulator does.
 */
import type { EnvironmentModel } from "../../../src/env/types";
import type { EnvContext, EnvironmentPort, ReportHandle } from "../../../src/sim";
import type { AmbientLevel, Layout } from "../../../src/types";

export type HookName = "onEnvCommand" | "onStateChanged";

export interface HookOrigin {
  hook: HookName;
  /** The SetAmbient area id, or the changed entity id. */
  subject: string;
}

export interface ScheduleRecord extends HookOrigin {
  kind: "schedule";
  /** Position in the call log. */
  seq: number;
  now: number;
  at: number;
  entityId: string;
  value: number;
  handle: ReportHandle;
  /** State of every light in the layout at the call, by entity id. */
  lightStates: Record<string, string | undefined>;
  /** Ambient level of every Area at the call, by Area id. */
  levels: Record<string, AmbientLevel | undefined>;
  /** The sensor's own state at the call. */
  sensorState: string | undefined;
}

export interface CancelRecord extends HookOrigin {
  kind: "cancel";
  seq: number;
  now: number;
  handle: ReportHandle;
}

export type CallRecord = ScheduleRecord | CancelRecord;

export interface RecordingPort {
  port: EnvironmentPort;
  readonly calls: readonly CallRecord[];
  /** Number of hook calls seen, by hook. */
  readonly hookCalls: Readonly<Record<HookName, number>>;
}

export function recordingPort(model: EnvironmentModel, layout: Layout): RecordingPort {
  const calls: CallRecord[] = [];
  const hookCalls: Record<HookName, number> = { onEnvCommand: 0, onStateChanged: 0 };
  const levels: Record<string, AmbientLevel | undefined> = {};
  for (const area of layout.areas) if (!(area.id in levels)) levels[area.id] = undefined;
  const lightIds = [...new Set(layout.areas.flatMap((a) => a.lights.map((l) => l.entityId)))];

  function wrap(ctx: EnvContext, origin: HookOrigin): EnvContext {
    return {
      get now() {
        return ctx.now;
      },
      getState: (id) => ctx.getState(id),
      scheduleSensorReport(at, entityId, value) {
        const lightStates: Record<string, string | undefined> = {};
        for (const id of lightIds) lightStates[id] = ctx.getState(id);
        const sensorState = ctx.getState(entityId);
        const handle = ctx.scheduleSensorReport(at, entityId, value);
        calls.push({
          kind: "schedule",
          seq: calls.length,
          ...origin,
          now: ctx.now,
          at,
          entityId,
          value,
          handle,
          lightStates,
          levels: { ...levels },
          sensorState,
        });
        return handle;
      },
      cancelSensorReport(handle) {
        calls.push({ kind: "cancel", seq: calls.length, ...origin, now: ctx.now, handle });
        ctx.cancelSensorReport(handle);
      },
    };
  }

  const port: EnvironmentPort = {};
  if (model.onEnvCommand !== undefined) {
    const inner = model.onEnvCommand.bind(model);
    port.onEnvCommand = (command, ctx) => {
      hookCalls.onEnvCommand += 1;
      const subject = command.kind === "SetAmbient" ? command.area : command.kind;
      if (command.kind === "SetAmbient" && command.area in levels) levels[command.area] = command.level;
      inner(command, wrap(ctx, { hook: "onEnvCommand", subject }));
    };
  }
  if (model.onStateChanged !== undefined) {
    const inner = model.onStateChanged.bind(model);
    port.onStateChanged = (change, ctx) => {
      hookCalls.onStateChanged += 1;
      inner(change, wrap(ctx, { hook: "onStateChanged", subject: change.entityId }));
    };
  }
  return { port, calls, hookCalls };
}
