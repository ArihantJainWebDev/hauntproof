/**
 * Hand-built trace steps for explorer unit tests.
 */
import type { CausalLink, EnvCommand, TraceStep } from "../../../src/types";

export function link(automationId: string, causedByStep?: number): CausalLink {
  return {
    automationId,
    triggerIndex: 0,
    triggerDescription: "test trigger",
    conditions: [],
    runOutcome: "started",
    ...(causedByStep !== undefined ? { causedByStep } : {}),
  };
}

/** A state step. With `cause`, it is an automation write; without, an environment write. */
export function stateStep(
  index: number,
  time: number,
  entityId: string,
  old: string | null,
  next: string,
  cause?: CausalLink,
): TraceStep {
  return {
    index,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
    ...(cause !== undefined ? { cause } : {}),
  };
}

export function envStep(index: number, time: number, command: EnvCommand): TraceStep {
  return { index, time, channel: "env", event: { kind: "EnvCommand", command } };
}

export function automationStep(index: number, time: number, cause: CausalLink): TraceStep {
  return { index, time, channel: "automation", event: { kind: "TimerFired", id: `auto-${index}` }, cause };
}

export function timerStep(index: number, time: number, id: string): TraceStep {
  return { index, time, channel: "timer", event: { kind: "TimerFired", id } };
}

export function sensorStep(index: number, time: number, entityId: string, value: number): TraceStep {
  return { index, time, channel: "sensor", event: { kind: "SensorReport", entityId, value } };
}

/** Builds a trace from step factories, assigning indexes in order. */
export function trace(...makers: Array<(index: number) => TraceStep>): TraceStep[] {
  return makers.map((make, i) => make(i));
}
