import { describe, expect, it } from "vitest";
import type { StateTrigger } from "../../src/types";
import type { TransitionContext, WaitHold } from "../../src/sim/types";
import { holdForStateTrigger } from "../../src/sim/triggers/stateTrigger";
import { waitHolds } from "../../src/sim/triggers/waitHold";

// The rows named here (R-04, R-05, R-06, R-11, R-34, R-10, R-40) are simulator
// register rows. Test names describe the modelled behaviour as the simulator's
// assumption, not as a checked Home Assistant fact.

const ENTITY = "light.hall";

function stateTrigger(opts: { from?: string[]; to?: string[] }): StateTrigger {
  return { kind: "state", entityIds: [ENTITY], for: 5_000, ...opts };
}

function transition(old: string | null, next: string): TransitionContext {
  return { entityId: ENTITY, old, new: next };
}

describe("waitHolds: stays", () => {
  const hold: WaitHold = { holdKind: "stays", heldValue: "on" };

  it("R-04: assumed stays hold continues while the entity keeps the state that started the wait", () => {
    expect(waitHolds(hold, "on")).toBe(true);
  });

  it.each(["off", "unavailable", "unknown", "", "On"])(
    "R-04: assumed stays hold fails for any other state (%j)",
    (current) => {
      expect(waitHolds(hold, current)).toBe(false);
    },
  );
});

describe("waitHolds: not_returned", () => {
  const hold: WaitHold = { holdKind: "not_returned", heldValue: "on" };

  it("R-34: assumed not_returned hold fails when the entity returns to the state it left", () => {
    expect(waitHolds(hold, "on")).toBe(false);
  });

  it.each(["off", "unavailable", "dim", "unknown"])(
    "R-34: assumed not_returned hold continues for any state other than the one left (%j)",
    (current) => {
      expect(waitHolds(hold, current)).toBe(true);
    },
  );
});

describe("waitHolds: in_range", () => {
  const above300: WaitHold = { holdKind: "in_range", above: 300 };

  it.each(["400", "300.5", " 301 ", "1e3"])(
    "R-11: assumed in_range hold continues for an in-range value (%j, above 300)",
    (current) => {
      expect(waitHolds(above300, current)).toBe(true);
    },
  );

  it.each(["280", "-5"])(
    "R-11: assumed in_range hold fails for an out-of-range value (%j, above 300)",
    (current) => {
      expect(waitHolds(above300, current)).toBe(false);
    },
  );

  it("R-10: assumed in_range hold fails for a value equal to the threshold", () => {
    expect(waitHolds(above300, "300")).toBe(false);
    expect(waitHolds({ holdKind: "in_range", below: 50 }, "50")).toBe(false);
  });

  it.each(["unknown", "unavailable"])(
    "R-11: assumed in_range hold fails for a no_match value (%j)",
    (current) => {
      expect(waitHolds(above300, current)).toBe(false);
    },
  );

  it.each(["abc", "", "0x10", "1__0"])(
    "R-11: assumed in_range hold fails for an error (non-numeric) value (%j)",
    (current) => {
      expect(waitHolds(above300, current)).toBe(false);
    },
  );

  it("R-40: assumed nan classifies as match, so the in_range hold continues", () => {
    expect(waitHolds(above300, "nan")).toBe(true);
    expect(waitHolds({ holdKind: "in_range", above: 10, below: 20 }, "NaN")).toBe(true);
  });

  it("R-11: assumed in_range hold with above and below holds only strictly between them", () => {
    const band: WaitHold = { holdKind: "in_range", above: 10, below: 20 };
    expect(waitHolds(band, "15")).toBe(true);
    expect(waitHolds(band, "10")).toBe(false);
    expect(waitHolds(band, "20")).toBe(false);
    expect(waitHolds(band, "25")).toBe(false);
    expect(waitHolds(band, "5")).toBe(false);
  });

  it("R-11: assumed in_range hold with only below holds strictly under it", () => {
    const below50: WaitHold = { holdKind: "in_range", below: 50 };
    expect(waitHolds(below50, "49.9")).toBe(true);
    expect(waitHolds(below50, "51")).toBe(false);
  });
});

describe("holdForStateTrigger", () => {
  it("R-06: assumed neither from nor to set gives a stays hold on the new state", () => {
    expect(holdForStateTrigger(stateTrigger({}), transition("off", "on"))).toEqual({
      holdKind: "stays",
      heldValue: "on",
    });
  });

  it("R-04, R-05: assumed only to set gives a stays hold on the new state", () => {
    expect(holdForStateTrigger(stateTrigger({ to: ["on", "dim"] }), transition("off", "dim"))).toEqual({
      holdKind: "stays",
      heldValue: "dim",
    });
  });

  it("R-34: assumed only from set gives a not_returned hold on the old state", () => {
    expect(holdForStateTrigger(stateTrigger({ from: ["on", "dim"] }), transition("on", "off"))).toEqual({
      holdKind: "not_returned",
      heldValue: "on",
    });
  });

  it("R-04: assumed from and to both set gives a stays hold on the new state", () => {
    expect(
      holdForStateTrigger(stateTrigger({ from: ["off"], to: ["on", "dim"] }), transition("off", "on")),
    ).toEqual({ holdKind: "stays", heldValue: "on" });
  });

  const combos: Array<[string, { from?: string[]; to?: string[] }]> = [
    ["neither set", {}],
    ["only to set", { to: ["on"] }],
    ["only from set", { from: ["off"] }],
    ["from and to set", { from: ["off"], to: ["on"] }],
  ];

  it.each(combos)(
    "R-04, R-36: a new wait's hold continues for the state that started it (%s)",
    (_label, opts) => {
      const hold = holdForStateTrigger(stateTrigger(opts), transition("off", "on"));
      expect(waitHolds(hold, "on")).toBe(true);
    },
  );
});
