import type { Area, Layout, StepAnnotation, TimeMs, TraceChannel, TraceStep } from "@hauntproof/engine";

/**
 * Pure projection of a counterexample trace prefix into room state. It folds
 * recorded effects only and never simulates. A value the trace does not record
 * stays null and is shown as "not reported".
 */
export interface RoomProjection {
  area: Area;
  /** Modelled lux when the trace records it, else the room's latest lux sensor report. */
  lux: number | null;
  /** Where `lux` comes from: the environment model, a sensor report, or nothing yet. */
  luxSource: "model" | "sensor" | null;
  lights: Array<{ entityId: string; state: string | null; active: boolean }>;
  sensors: Array<{ entityId: string; value: number | null; reported: boolean }>;
  doors: Array<{ entityId: string; state: string | null }>;
  motion: Array<{ entityId: string; state: string | null }>;
}

export interface TraceProjection {
  selected: TraceStep | null;
  selectedIndex: number;
  rooms: RoomProjection[];
  /** Every entity the prefix changed, in first-change order (text view, works without a layout). */
  entities: Array<{ entityId: string; state: string }>;
  /** Latest lux per area id from the prefix. */
  lux: Record<string, number>;
  violationStepIndex: number;
  eventLabels: Array<{ index: number; time: TimeMs; channel: TraceChannel; label: string }>;
}

export type TraceCheck = { ok: true } | { ok: false; reason: string };

export const NOT_REPORTED = "not reported";

/** A trace the replay can show: non-empty, indexed in order, non-decreasing time, violation inside it. */
export function checkTrace(trace: readonly TraceStep[], violationStepIndex: number): TraceCheck {
  if (trace.length === 0) return { ok: false, reason: "This counterexample has no steps to replay." };
  for (let i = 0; i < trace.length; i += 1) {
    const step = trace[i];
    if (step.index !== i) return { ok: false, reason: `Step ${i + 1} has index ${step.index}; steps must be numbered in order.` };
    if (!Number.isFinite(step.time) || step.time < 0) return { ok: false, reason: `Step ${i + 1} has an invalid time.` };
    if (i > 0 && step.time < trace[i - 1].time) return { ok: false, reason: `Time goes backwards at step ${i + 1}.` };
  }
  if (!Number.isInteger(violationStepIndex) || violationStepIndex < 0 || violationStepIndex >= trace.length) {
    return { ok: false, reason: `The violation points at step ${violationStepIndex + 1}, outside the ${trace.length}-step trace.` };
  }
  return { ok: true };
}

export function eventLabel(step: TraceStep): string {
  switch (step.event.kind) {
    case "EnvCommand": {
      const command = step.event.command;
      switch (command.kind) {
        case "Motion": return `Motion ${command.on ? "detected" : "cleared"} in ${command.area}`;
        case "Presence": return `${command.person} ${command.home ? "arrives home" : "leaves"}`;
        case "Door": return `${command.entityId} ${command.open ? "opened" : "closed"}`;
        case "SetAmbient": return `Daylight in ${command.area} set to ${command.level}`;
        case "ManualToggle": return `${command.light} toggled by hand`;
        case "FireOpaque": return `Unmodelled trigger ${command.triggerIndex + 1} of ${command.automationId} fires`;
        case "Advance": return command.deltaMs === "to_next_timer" ? "Time advances to the next timer" : `Time advances ${command.deltaMs / 1000} s`;
      }
      return "Environment command";
    }
    case "SensorReport": return `${step.event.entityId} reports ${step.event.value}`;
    case "StateChanged": return `${step.event.entityId}: ${step.event.old ?? "unknown"} → ${step.event.new}`;
    case "TimerFired": return `Timer ${step.event.id} fired`;
  }
}

export const clampIndex = (index: number, length: number) => (length === 0 ? 0 : Math.min(length - 1, Math.max(0, Math.trunc(Number.isFinite(index) ? index : 0))));

/**
 * `initialStates` (optional) are recorded states before step 1. They fill in
 * values the prefix has not changed yet, and a lux sensor's numeric starting
 * state counts as its reading. They never appear in `entities`, which lists
 * changes only.
 */
export function projectTrace(trace: readonly TraceStep[], layout: Layout | null, index: number, violationStepIndex: number, initialStates: Readonly<Record<string, string>> = {}): TraceProjection {
  const selectedIndex = clampIndex(index, trace.length);
  const prefix = trace.slice(0, trace.length === 0 ? 0 : selectedIndex + 1);
  const states = new Map<string, string>(Object.entries(initialStates));
  const changed = new Map<string, string>();
  const values = new Map<string, number>();
  const lux: Record<string, number> = {};
  const luxSensors = new Set((layout?.areas ?? []).flatMap((area) => area.luxSensors));
  for (const [entityId, state] of states) {
    const value = state.trim() === "" ? Number.NaN : Number(state);
    if (luxSensors.has(entityId) && Number.isFinite(value)) values.set(entityId, value);
  }
  for (const step of prefix) {
    if (step.effect) {
      states.set(step.effect.entityId, step.effect.new);
      changed.set(step.effect.entityId, step.effect.new);
    }
    if (step.event.kind === "SensorReport") values.set(step.event.entityId, step.event.value);
    if (step.lux) lux[step.lux.area] = step.lux.new;
  }
  const selected = trace.length === 0 ? null : trace[selectedIndex];
  const reportedNow = selected?.event.kind === "SensorReport" ? selected.event.entityId : null;
  const activeNow = selected?.effect?.entityId ?? null;
  const rooms: RoomProjection[] = (layout?.areas ?? []).map((area) => {
    const modelled = lux[area.id];
    const reported = area.luxSensors.map((entityId) => values.get(entityId)).find((value) => value !== undefined);
    return {
    area,
    lux: modelled ?? reported ?? null,
    luxSource: modelled !== undefined ? "model" as const : reported !== undefined ? "sensor" as const : null,
    lights: area.lights.map(({ entityId }) => ({ entityId, state: states.get(entityId) ?? null, active: entityId === activeNow })),
    sensors: area.luxSensors.map((entityId) => ({ entityId, value: values.get(entityId) ?? null, reported: entityId === reportedNow })),
    doors: area.doors.map((entityId) => ({ entityId, state: states.get(entityId) ?? null })),
    motion: area.motionSensors.map((entityId) => ({ entityId, state: states.get(entityId) ?? null })),
    };
  });
  return {
    selected,
    selectedIndex,
    rooms,
    entities: [...changed].map(([entityId, state]) => ({ entityId, state })),
    lux,
    violationStepIndex,
    eventLabels: trace.map((step) => ({ index: step.index, time: step.time, channel: step.channel, label: eventLabel(step) })),
  };
}

/**
 * Overlays the engine's annotation (M6) on a projection: every room's lux
 * becomes the modelled lux after the selected step (`roomLux`), which exists
 * for rooms without a sensor too. Rooms the annotation leaves at null keep the
 * trace-derived value. Without an annotation the projection is returned as is.
 */
export function annotateProjection(projection: TraceProjection, note: StepAnnotation | undefined): TraceProjection {
  if (!note) return projection;
  return {
    ...projection,
    rooms: projection.rooms.map((room) => {
      const modelled = note.roomLux[room.area.id];
      return typeof modelled === "number" ? { ...room, lux: modelled, luxSource: "model" as const } : room;
    }),
  };
}
