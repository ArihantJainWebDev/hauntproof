/**
 * Unit tests for Ghost_Identity (task 7.1). Requirements 11.1, 11.2 (F-17).
 *
 * Fixed examples: parsing Finding ids, malformed ids, identity from a violation for each
 * explorer source, a loop-check poltergeist matching a spec poltergeist on the same
 * entity, key strings, and the class-mismatch guard. The property is task 7.2.
 */
import { describe, expect, it } from "vitest";
import { LOOP_CHECK_SENTENCE_PREFIX } from "../../src/explore/loopCheck";
import {
  findingEntity,
  identityOfFinding,
  identityOfKeyString,
  identityOfViolation,
  identityString,
  parseFindingId,
  sameIdentity,
} from "../../src/fix/identity";
import { oscillatingEntityOf } from "../../src/fix/templates/oscillation";
import type { Finding, GhostClass, Monitor, TraceStep, Violation } from "../../src/types";
import { DEFAULT_ASSUMPTIONS } from "../../src/env";

const stability: Monitor = {
  kind: "Stability",
  entityId: "light.living_room",
  maxFlips: 3,
  windowMs: 60_000,
  sentence: "The living room light shall not flip more than 3 times in 1 minute.",
};
const invariant: Monitor = {
  kind: "Invariant",
  guard: [{ kind: "is", entityId: "binary_sensor.hallway_motion", state: "on", negated: false }],
  forbidden: { entityId: "light.hallway", state: "off" },
  toleranceMs: 0,
  sentence: "While hallway motion is on, the hallway light shall not be off.",
};
const response: Monitor = {
  kind: "Response",
  trigger: [{ kind: "is", entityId: "binary_sensor.door", state: "on", negated: false }],
  required: { entityId: "lock.front", state: "locked" },
  withinMs: 60_000,
  sentence: "When the door closes, the front lock shall be locked within 1 minute.",
};
const monitors: Monitor[] = [stability, invariant, response];

function flip(index: number, entityId: string, value: string): TraceStep {
  return {
    index,
    time: index * 1000,
    channel: "state",
    event: { kind: "StateChanged", entityId, old: value === "on" ? "off" : "on", new: value },
    effect: { entityId, old: value === "on" ? "off" : "on", new: value },
  };
}

const trace: TraceStep[] = [flip(0, "light.living_room", "on"), flip(1, "light.living_room", "off")];

function violation(monitor: Violation["monitor"], sentence = "s", stepIndex = 1): Violation {
  return { sentence, monitor, stepIndex, time: stepIndex * 1000 };
}

function finding(id: string, ghostClass: GhostClass, v: Violation, involved: string[] = []): Finding {
  return {
    id,
    ghostClass,
    title: "t",
    violation: v,
    involvedAutomationIds: involved,
    counterexample: { seed: 42, path: "0", commands: [], trace, violation: v, assumptions: DEFAULT_ASSUMPTIONS },
  };
}

describe("parseFindingId", () => {
  it("splits class at the first ':' and entity at the first '@'", () => {
    expect(parseFindingId("poltergeist:spec:0@light.living_room")).toEqual({
      ghostClass: "poltergeist",
      monitorKey: "spec:0",
      entity: "light.living_room",
    });
    expect(parseFindingId("phantom:spec:1@light.hallway")).toEqual({
      ghostClass: "phantom",
      monitorKey: "spec:1",
      entity: "light.hallway",
    });
    expect(parseFindingId("runaway:runaway@a,b@c")?.entity).toBe("a,b@c");
  });

  it("returns null for malformed ids", () => {
    for (const id of ["", "poltergeist", "poltergeist:loop", "poltergeist:loop@", "ghost:loop@light.a", "poltergeist:@light.a", "x@poltergeist:loop"]) {
      expect(parseFindingId(id)).toBeNull();
    }
  });
});

describe("identityOfViolation", () => {
  it("follows the explorer key table for each source", () => {
    expect(identityOfViolation(violation(stability), trace)).toEqual({ ghostClass: "poltergeist", entity: "light.living_room" });
    expect(identityOfViolation(violation(invariant), trace)).toEqual({ ghostClass: "phantom", entity: "light.hallway" });
    expect(identityOfViolation(violation(response), trace)).toEqual({ ghostClass: "unmet_response", entity: "lock.front" });
    expect(identityOfViolation(violation("oscillation"), trace)).toEqual({ ghostClass: "poltergeist", entity: "light.living_room" });
    expect(identityOfViolation(violation("runaway_loop"), trace, { runawayIds: ["b", "a"] })).toEqual({
      ghostClass: "runaway",
      entity: "a,b",
    });
  });

  it("returns null when the entity cannot be determined", () => {
    expect(identityOfViolation(violation("runaway_loop"), trace)).toBeNull();
    expect(identityOfViolation(violation("oscillation", "s", 9), trace)).toBeNull();
  });

  it("gives a loop-check violation the same identity as the spec poltergeist on its entity (11.2)", () => {
    const loop = violation("oscillation", `${LOOP_CHECK_SENTENCE_PREFIX} light.living_room flipped 4 times`);
    const fromLoop = identityOfViolation(loop, trace);
    const fromSpec = identityOfViolation(violation(stability), trace);
    expect(fromLoop).not.toBeNull();
    expect(sameIdentity(fromLoop!, fromSpec!)).toBe(true);
    expect(identityOfViolation(loop, trace, { loopEntity: "light.kitchen" })?.entity).toBe("light.kitchen");
  });
});

describe("identityOfFinding", () => {
  it("reads the id, and treats spec, oscillation and loop poltergeists on one entity as one ghost", () => {
    const spec = finding("poltergeist:spec:0@light.living_room", "poltergeist", violation(stability));
    const loop = finding("poltergeist:loop@light.living_room", "poltergeist", violation("oscillation"));
    const osc = finding("poltergeist:oscillation@light.living_room", "poltergeist", violation("oscillation"));
    const a = identityOfFinding(spec)!;
    expect(a).toEqual({ ghostClass: "poltergeist", entity: "light.living_room" });
    expect(sameIdentity(a, identityOfFinding(loop)!)).toBe(true);
    expect(sameIdentity(a, identityOfFinding(osc)!)).toBe(true);
  });

  it("distinguishes classes and entities", () => {
    const polt = identityOfFinding(finding("poltergeist:spec:0@light.hallway", "poltergeist", violation(stability)))!;
    const phantom = identityOfFinding(finding("phantom:spec:1@light.hallway", "phantom", violation(invariant)))!;
    const other = identityOfFinding(finding("poltergeist:spec:0@light.kitchen", "poltergeist", violation(stability)))!;
    expect(sameIdentity(polt, phantom)).toBe(false);
    expect(sameIdentity(polt, other)).toBe(false);
  });

  it("returns null when the id's class disagrees with Finding.ghostClass", () => {
    expect(identityOfFinding(finding("phantom:spec:1@light.hallway", "poltergeist", violation(stability)))).toBeNull();
  });

  it("falls back to the violation when the id does not parse", () => {
    expect(identityOfFinding(finding("unparseable", "phantom", violation(invariant)))).toEqual({
      ghostClass: "phantom",
      entity: "light.hallway",
    });
    expect(identityOfFinding(finding("unparseable", "runaway", violation("runaway_loop"), ["b", "a"]))).toEqual({
      ghostClass: "runaway",
      entity: "a,b",
    });
    expect(identityOfFinding(finding("unparseable", "phantom", violation(stability)))).toBeNull();
  });

  it("keeps oscillatingEntityOf on the findingEntity rule", () => {
    const f = finding("poltergeist:loop@light.living_room", "poltergeist", violation("oscillation"));
    expect(findingEntity(f)).toBe("light.living_room");
    expect(oscillatingEntityOf(f)).toBe("light.living_room");
    expect(oscillatingEntityOf(finding("phantom:spec:1@light.hallway", "phantom", violation(invariant)))).toBeNull();
    expect(oscillatingEntityOf(finding("no-entity", "poltergeist", violation(stability)))).toBe("light.living_room");
  });
});

describe("identityOfKeyString", () => {
  it("maps explorer keys to identities", () => {
    expect(identityOfKeyString("loop@light.a", monitors)).toEqual({ ghostClass: "poltergeist", entity: "light.a" });
    expect(identityOfKeyString("oscillation@light.a", monitors)).toEqual({ ghostClass: "poltergeist", entity: "light.a" });
    expect(identityOfKeyString("runaway@a,b", monitors)).toEqual({ ghostClass: "runaway", entity: "a,b" });
    expect(identityOfKeyString("spec:1@light.hallway", monitors)).toEqual({ ghostClass: "phantom", entity: "light.hallway" });
    expect(identityOfKeyString("spec:2@lock.front", monitors)).toEqual({ ghostClass: "unmet_response", entity: "lock.front" });
  });

  it("returns null for malformed keys", () => {
    for (const key of ["loop", "loop@", "spec:3@light.a", "spec:01@light.a", "spec:-1@light.a", "other@light.a"]) {
      expect(identityOfKeyString(key, monitors)).toBeNull();
    }
  });
});

describe("identityString", () => {
  it("is class@entity", () => {
    expect(identityString({ ghostClass: "phantom", entity: "light.hallway" })).toBe("phantom@light.hallway");
  });
});
