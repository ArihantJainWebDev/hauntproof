// Unit tests for normalisation (task 4.3).
// Requirements: 11.1, 11.2, 11.4, 11.5, 11.8.
import type { CausalLink, TraceStep } from "@hauntproof/engine";
import { describe, expect, it } from "vitest";
import { haFlips, haSequences, hpFlips, hpSequences, normaliseValue } from "../src/normalise";
import type { RawCapture, RawCaptureEntry } from "../src/normalise";
import { loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";

function load(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

function byRole(def: ScenarioDefinition, role: string): string {
  const h = def.json.helpers.find((x) => x.role === role);
  if (h === undefined) throw new Error(`no ${role} Helper in ${def.json.id}`);
  return h.entityId;
}

const S1 = load("s1");
const WINDOW_END = S1.json.schedule.endMs;
const LIGHT = byRole(S1, "light");
const MOTION = byRole(S1, "motion");
const AMBIENT = byRole(S1, "ambient");
const LUX = byRole(S1, "lux");

const T0_ISO = "2025-10-31T20:00:00.000Z";
const T0_MS = Date.parse(T0_ISO);

interface ChangeSpec {
  entityId: string;
  old: string | null;
  new: string;
  offsetMs: number;
  contextId?: string;
  parentId?: string | null;
}

function entry(c: ChangeSpec): RawCaptureEntry {
  const iso = new Date(T0_MS + c.offsetMs).toISOString();
  return {
    event: {
      type: "event",
      event: {
        event_type: "state_changed",
        time_fired: iso,
        context: { id: c.contextId ?? `ctx-${c.entityId}-${c.offsetMs}`, parent_id: c.parentId ?? null, user_id: null },
        data: {
          entity_id: c.entityId,
          old_state: c.old === null ? null : { entity_id: c.entityId, state: c.old },
          new_state: { entity_id: c.entityId, state: c.new },
        },
      },
    },
    haEventIso: iso,
    // Local receipt deliberately later than the HA event time: offsets must not use it.
    localReceiptIso: new Date(T0_MS + c.offsetMs + 137).toISOString(),
  };
}

function capture(changes: ChangeSpec[]): RawCapture {
  return { subscribedAtIso: new Date(T0_MS - 500).toISOString(), t0HaIso: T0_ISO, entries: changes.map(entry) };
}

const CAUSE: CausalLink = {
  automationId: "s1_a_light_on",
  triggerIndex: 0,
  triggerDescription: "state to on",
  conditions: [],
  runOutcome: "started",
};

function step(index: number, time: number, entityId: string, old: string | null, value: string, cause?: CausalLink): TraceStep {
  return {
    index,
    time,
    channel: "state",
    event: { kind: "StateChanged", entityId, old, new: value },
    effect: { entityId, old, new: value },
    ...(cause !== undefined ? { cause } : {}),
  };
}

describe("normaliseValue (Requirement 11.5)", () => {
  it('turns "360.0" and "360" on input_number.living_lux into the number 360', () => {
    expect(normaliseValue(LUX, "360.0")).toBe(360);
    expect(normaliseValue(LUX, "360")).toBe(360);
    expect(normaliseValue(LUX, "360.0")).toBe(normaliseValue(LUX, "360"));
  });

  it('keeps "on", "unknown" and "unavailable" as strings', () => {
    expect(normaliseValue(LIGHT, "on")).toBe("on");
    expect(normaliseValue(LUX, "unknown")).toBe("unknown");
    expect(normaliseValue(LUX, "unavailable")).toBe("unavailable");
  });

  it("keeps a numeric-looking value on an input_boolean as a string", () => {
    expect(normaliseValue(LIGHT, "360")).toBe("360");
    expect(normaliseValue(MOTION, "1.0")).toBe("1.0");
  });
});

describe("haSequences (Requirements 11.1, 11.2, 11.4)", () => {
  it("has one sequence per declared Helper, empty when it never changed", () => {
    const seqs = haSequences(capture([]), S1, [], WINDOW_END);
    expect(Object.keys(seqs).sort()).toEqual(S1.json.helpers.map((h) => h.entityId).sort());
    for (const seq of Object.values(seqs)) expect(seq).toEqual([]);
  });

  it("uses HA event time minus T0 with no correction and normalises values", () => {
    const seqs = haSequences(
      capture([
        { entityId: MOTION, old: "off", new: "on", offsetMs: 0 },
        { entityId: LIGHT, old: "off", new: "on", offsetMs: 23, parentId: "ctx-auto" },
        { entityId: LUX, old: "10.0", new: "360.0", offsetMs: 2041 },
      ]),
      S1,
      [],
      WINDOW_END,
    );
    expect(seqs[MOTION]).toEqual([{ offsetMs: 0, value: "on" }]);
    expect(seqs[LIGHT]).toEqual([{ offsetMs: 23, value: "on" }]);
    expect(seqs[LUX]).toEqual([{ offsetMs: 2041, value: 360 }]);
  });

  it("drops entries before T0 and after the window end, keeping both bounds and the 1 s margin", () => {
    // The Compared_Window ends at WINDOW_END − 1000; entries in the margin up to
    // WINDOW_END stay for the Comparator, which applies the margin rule.
    const cw = WINDOW_END - 1000;
    const seqs = haSequences(
      capture([
        { entityId: MOTION, old: "on", new: "off", offsetMs: -1 },
        { entityId: MOTION, old: "off", new: "on", offsetMs: 0 },
        { entityId: MOTION, old: "on", new: "off", offsetMs: cw },
        { entityId: MOTION, old: "off", new: "on", offsetMs: cw + 1 },
        { entityId: MOTION, old: "on", new: "off", offsetMs: WINDOW_END },
        { entityId: MOTION, old: "off", new: "on", offsetMs: WINDOW_END + 1 },
      ]),
      S1,
      [],
      WINDOW_END,
    );
    expect(seqs[MOTION]).toEqual([
      { offsetMs: 0, value: "on" },
      { offsetMs: cw, value: "off" },
      { offsetMs: cw + 1, value: "on" },
      { offsetMs: WINDOW_END, value: "off" },
    ]);
  });

  it("excludes an ambient change without a Driver context and keeps one with a Driver context", () => {
    const raw = capture([
      { entityId: AMBIENT, old: "10.0", new: "50.0", offsetMs: 500, contextId: "ctx-other" },
      { entityId: AMBIENT, old: "50.0", new: "20.0", offsetMs: 900, contextId: "ctx-driver" },
    ]);
    const seqs = haSequences(raw, S1, ["ctx-driver"], WINDOW_END);
    expect(seqs[AMBIENT]).toEqual([{ offsetMs: 900, value: 20 }]);
    expect(haSequences(raw, S1, [], WINDOW_END)[AMBIENT]).toEqual([]);
  });
});

describe("hpSequences (Requirement 11.1)", () => {
  it("uses step.time, normalises values and keeps the same range as the HA side", () => {
    const seqs = hpSequences(
      {
        trace: [
          step(0, 0, MOTION, "off", "on"),
          step(1, 0, LIGHT, "off", "on", CAUSE),
          step(2, 2000, LUX, "10", "360"),
          step(3, WINDOW_END, LIGHT, "on", "off", CAUSE),
          step(4, WINDOW_END + 1, LIGHT, "off", "on", CAUSE),
        ],
      },
      S1,
      WINDOW_END,
    );
    expect(seqs[MOTION]).toEqual([{ offsetMs: 0, value: "on" }]);
    expect(seqs[LIGHT]).toEqual([
      { offsetMs: 0, value: "on" },
      { offsetMs: WINDOW_END, value: "off" },
    ]);
    expect(seqs[LUX]).toEqual([{ offsetMs: 2000, value: 360 }]);
    expect(seqs[AMBIENT]).toEqual([]);
  });
});

describe("Flip detection (Requirement 11.8)", () => {
  it("HA: a Driver-caused light change is not a Flip; an automation-caused one is", () => {
    const raw = capture([
      { entityId: LIGHT, old: "off", new: "on", offsetMs: 100, contextId: "ctx-driver", parentId: null },
      { entityId: LIGHT, old: "on", new: "off", offsetMs: 2100, contextId: "ctx-b", parentId: "ctx-trigger" },
    ]);
    expect(haFlips(raw, S1, WINDOW_END)).toEqual([2100]);
  });

  it("Hauntproof: a light step without a cause is not a Flip; one with a cause is", () => {
    const trace = {
      trace: [step(0, 100, LIGHT, "off", "on"), step(1, 2100, LIGHT, "on", "off", CAUSE)],
    };
    expect(hpFlips(trace, S1, WINDOW_END)).toEqual([2100]);
  });

  it("both sides keep Flips in the 1 s margin up to the window end and drop later ones", () => {
    const cw = WINDOW_END - 1000;
    const raw = capture([
      { entityId: LIGHT, old: "off", new: "on", offsetMs: cw + 500, parentId: "ctx-t1" },
      { entityId: LIGHT, old: "on", new: "off", offsetMs: WINDOW_END, parentId: "ctx-t2" },
      { entityId: LIGHT, old: "off", new: "on", offsetMs: WINDOW_END + 1, parentId: "ctx-t3" },
    ]);
    expect(haFlips(raw, S1, WINDOW_END)).toEqual([cw + 500, WINDOW_END]);
    const trace = {
      trace: [
        step(0, cw + 500, LIGHT, "off", "on", CAUSE),
        step(1, WINDOW_END, LIGHT, "on", "off", CAUSE),
        step(2, WINDOW_END + 1, LIGHT, "off", "on", CAUSE),
      ],
    };
    expect(hpFlips(trace, S1, WINDOW_END)).toEqual([cw + 500, WINDOW_END]);
  });
});
