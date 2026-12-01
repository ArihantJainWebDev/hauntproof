import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { touchedLayout } from "../src/features/landing/HeroReplay";
import { parseHeroTrace } from "../src/features/landing/heroTrace";
import { luxReadout } from "../src/features/replay/Room";
import { projectTrace } from "../src/features/replay/traceProjection";
import { Twin } from "../src/features/replay/Twin";
import { parseLayout, sampleById } from "../src/samples";

/**
 * Regression (reported from the deployed landing, 1 Dec): rooms without a lux
 * sensor showed "lux –", which read as broken. They now say "no lux sensor",
 * a room whose sensor has not reported says so, and the hero leaves out rooms
 * its trace never touches.
 */
const hollow = () => {
  const sample = sampleById("hollow-house");
  const layout = sample ? parseLayout(sample.layout) : null;
  if (!layout) throw new Error("hollow-house layout missing");
  return layout;
};

describe("bugfix: room lux readouts", () => {
  it("names each case instead of a dash", () => {
    expect(luxReadout(null, null, null, false)).toEqual({ short: "no lux sensor", long: "no lux sensor in this room" });
    expect(luxReadout(null, null, null, true).short).toBe("lux not reported yet");
    expect(luxReadout(355, null, "sensor", true).short).toBe("sensor 355 lx");
    expect(luxReadout(5, { old: 5, new: 355 }, "model", true).short).toBe("lux 5 → 355");
  });

  it("the Hollow House twin shows no dash for any room", () => {
    const layout = hollow();
    render(<Twin assumptions={null} finding={null} label="twin" layout={layout} projection={projectTrace([], layout, 0, 0)} trace={[]} />);
    const svg = screen.getByRole("group", { name: "twin" });
    expect(svg.textContent).not.toContain("lux –");
    expect(screen.getByRole("group", { name: "Hallway, no lux sensor in this room" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Living room, lux not reported yet" })).toBeTruthy();
  });

  it("the hero keeps only rooms its trace touches, or every room when it touches none", () => {
    const layout = hollow();
    const step = { index: 0, time: 0, channel: "state", event: { kind: "StateChanged", entityId: "light.living_room", old: "off", new: "on" }, effect: { entityId: "light.living_room", old: "off", new: "on" } };
    const hero = parseHeroTrace({ trace: [step] });
    if (!hero) throw new Error("trace rejected");
    expect(touchedLayout(hero, layout).areas.map((area) => area.id)).toEqual(["living_room"]);
    const elsewhere = parseHeroTrace({ trace: [{ ...step, event: { ...step.event, entityId: "light.nowhere" }, effect: { ...step.effect, entityId: "light.nowhere" } }] });
    expect(touchedLayout(elsewhere!, layout).areas).toHaveLength(layout.areas.length);
  });
});
