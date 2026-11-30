import { describe, expect, it } from "vitest";
import { applyEffect, flipOf, isAutomationFlip, isStimulusStep } from "../../src/spec/timeline";
import type { CausalLink, EnvCommand, TraceStep } from "../../src/types";

const cause: CausalLink = {
  automationId: "auto_hall",
  triggerIndex: 0,
  triggerDescription: "state of binary_sensor.hall_motion to on",
  conditions: [],
  runOutcome: "started",
};

/** A `state` step that changes `entityId` from `old` to `next`. */
function stateStep(
  entityId: string,
  old: string | null,
  next: string,
  withCause?: CausalLink,
): TraceStep {
  const step: TraceStep = {
    index: 0,
    time: 0,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: next },
    effect: { entityId, old, new: next },
  };
  if (withCause !== undefined) step.cause = withCause;
  return step;
}

function envStep(command: EnvCommand): TraceStep {
  return { index: 0, time: 0, channel: "env", event: { kind: "EnvCommand", command } };
}

describe("applyEffect (Req 12.2)", () => {
  it("returns a new record with the effect applied and leaves the input unchanged", () => {
    const states = Object.freeze({ "light.hall": "off", "light.kitchen": "on" });
    const next = applyEffect(states, stateStep("light.hall", "off", "on"));
    expect(next).toEqual({ "light.hall": "on", "light.kitchen": "on" });
    expect(next).not.toBe(states);
    expect(states).toEqual({ "light.hall": "off", "light.kitchen": "on" });
  });

  it("returns an equal copy when the step has no effect", () => {
    const states = { "light.hall": "off" };
    const next = applyEffect(states, envStep({ kind: "Advance", deltaMs: 1000 }));
    expect(next).toEqual(states);
    expect(next).not.toBe(states);
  });
});

describe("flipOf (Req 13.1)", () => {
  it("is true for a changed value with a non-null old state", () => {
    expect(flipOf(stateStep("light.hall", "off", "on"), "light.hall")).toBe(true);
  });

  it("is false when effect.old is null", () => {
    expect(flipOf(stateStep("light.hall", null, "on"), "light.hall")).toBe(false);
  });

  it("is false when the value is unchanged", () => {
    expect(flipOf(stateStep("light.hall", "on", "on"), "light.hall")).toBe(false);
  });

  it("is false for a different entity or a step without effect", () => {
    expect(flipOf(stateStep("light.hall", "off", "on"), "light.kitchen")).toBe(false);
    expect(flipOf(envStep({ kind: "ManualToggle", light: "light.hall" }), "light.hall")).toBe(
      false,
    );
  });
});

describe("isAutomationFlip (Req 16.1)", () => {
  it("is true for a Flip with a cause", () => {
    expect(isAutomationFlip(stateStep("light.hall", "off", "on", cause))).toBe(true);
  });

  it("is false for a Flip without a cause", () => {
    expect(isAutomationFlip(stateStep("light.hall", "off", "on"))).toBe(false);
  });

  it("is false for a caused step that is not a Flip", () => {
    expect(isAutomationFlip(stateStep("light.hall", "on", "on", cause))).toBe(false);
    expect(isAutomationFlip(stateStep("light.hall", null, "on", cause))).toBe(false);
  });
});

describe("isStimulusStep (Req 16.2)", () => {
  it("is false for an env Advance step", () => {
    expect(isStimulusStep(envStep({ kind: "Advance", deltaMs: 5000 }))).toBe(false);
    expect(isStimulusStep(envStep({ kind: "Advance", deltaMs: "to_next_timer" }))).toBe(false);
  });

  const stimuli: EnvCommand[] = [
    { kind: "Motion", area: "hall", on: true },
    { kind: "Presence", person: "person.alex", home: true },
    { kind: "Door", entityId: "binary_sensor.front_door", open: true },
    { kind: "SetAmbient", area: "hall", level: "dark" },
    { kind: "ManualToggle", light: "light.hall" },
    { kind: "FireOpaque", automationId: "auto_hall", triggerIndex: 0 },
  ];

  it.each(stimuli.map((c) => [c.kind, c] as const))("is true for an env %s step", (_k, command) => {
    expect(isStimulusStep(envStep(command))).toBe(true);
  });

  it("is false for a non-env step", () => {
    expect(isStimulusStep(stateStep("light.hall", "off", "on", cause))).toBe(false);
  });
});
