import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { collectKnownEntities, explore, parseAutomations, parseHouseSpec, type Finding, type Layout } from "@hauntproof/engine";
import fc from "fast-check";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { HeroReplay, simulatedTime } from "../src/features/landing/HeroReplay";
import { Landing } from "../src/features/landing/Landing";
import { flippedEntity, flipsUpTo, HERO_HOLD_MS, HERO_LOOP_MS, heroFrameDelay, heroFrames, MAX_HERO_FRAMES, parseHeroTrace, type HeroTrace } from "../src/features/landing/heroTrace";
import { projectTrace } from "../src/features/replay/traceProjection";
import { parseLayout, sampleById } from "../src/samples";
import { installMatchMedia } from "./setup";

/**
 * The hero plays a recorded counterexample. These tests record one from the
 * real explorer on the Hollow House (seed 42, default budget), the same way the
 * golden file is produced, so no step here is hand-written.
 */
let layout: Layout;
let luxLoop: Finding;

beforeAll(() => {
  const sample = sampleById("hollow-house");
  if (!sample) throw new Error("hollow-house sample missing");
  const parsed = parseLayout(sample.layout);
  if (!parsed) throw new Error("hollow-house layout missing");
  layout = parsed;
  const ir = parseAutomations(sample.yaml);
  const monitors = parseHouseSpec(sample.spec, collectKnownEntities(ir, layout)).monitors;
  const result = explore({ ir, monitors, layout });
  if (!result.ok) throw new Error("explore failed");
  const finding = result.result.findings.find((f) => f.ghostClass === "poltergeist");
  if (!finding) throw new Error("no lux-loop finding on the Hollow House");
  luxLoop = finding;
});

afterEach(() => vi.useRealTimers());

const golden = (): HeroTrace => {
  const hero = parseHeroTrace({ label: "Hauntproof output, not an HA result", seed: 42, trace: luxLoop.counterexample.trace, finding: luxLoop });
  if (!hero) throw new Error("recorded trace rejected");
  return hero;
};

describe("parseHeroTrace", () => {
  it("accepts { trace, finding, label, seed } and a bare Finding", () => {
    const hero = golden();
    expect(hero.violationStepIndex).toBe(luxLoop.violation.stepIndex);
    expect(hero.finding).toBe(luxLoop);
    expect(hero.seed).toBe(42);
    const bare = parseHeroTrace(luxLoop);
    expect(bare?.trace).toBe(luxLoop.counterexample.trace);
    expect(bare?.violationStepIndex).toBe(luxLoop.violation.stepIndex);
  });

  it("accepts a trace without a finding, with or without a recorded violation", () => {
    const trace = luxLoop.counterexample.trace;
    expect(parseHeroTrace({ trace })?.violationStepIndex).toBeNull();
    expect(parseHeroTrace({ trace, violation: { stepIndex: 3 } })?.violationStepIndex).toBe(3);
  });

  it("rejects malformed files", () => {
    const trace = luxLoop.counterexample.trace;
    expect(parseHeroTrace(null)).toBeNull();
    expect(parseHeroTrace([])).toBeNull();
    expect(parseHeroTrace({ trace: [] })).toBeNull();
    expect(parseHeroTrace({ trace: [{ index: 0, time: 0 }] })).toBeNull();
    expect(parseHeroTrace({ trace: [trace[1], trace[0]] })).toBeNull();
    expect(parseHeroTrace({ trace: trace.map((step, i) => (i === 2 ? { ...step, time: -1 } : step)) })).toBeNull();
    expect(parseHeroTrace({ trace, violation: { stepIndex: trace.length } })).toBeNull();
    expect(parseHeroTrace({ trace: trace.map((step, i) => (i === 1 ? { ...step, channel: "radio" } : step)) })).toBeNull();
  });
});

describe("hero frames", () => {
  it("the recorded lux loop: frames end at the violation, start with the first command, and stay within the cap", () => {
    const hero = golden();
    const frames = heroFrames(hero, layout);
    console.info(`hero: ${hero.trace.length} steps, ${frames.length} frames, violation at step ${hero.violationStepIndex}`);
    expect(frames[0]).toBe(0);
    expect(frames.at(-1)).toBe(hero.violationStepIndex);
    expect(frames.length).toBeLessThanOrEqual(MAX_HERO_FRAMES);
  });

  it("property: frames are increasing, within the cap, inside the trace, and end at the violation", () => {
    const hero = golden();
    const length = hero.trace.length;
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 64 }), fc.integer({ min: 0, max: length - 1 }), (max, violation) => {
        const frames = heroFrames({ ...hero, finding: null, violationStepIndex: violation }, layout, max);
        expect(frames.length).toBeLessThanOrEqual(max);
        expect(frames.at(-1)).toBe(violation);
        for (let i = 1; i < frames.length; i += 1) expect(frames[i]).toBeGreaterThan(frames[i - 1]);
        expect(frames.every((index) => index >= 0 && index <= violation)).toBe(true);
      }),
      { seed: 42 },
    );
  });

  it("one pass lasts the loop time, and the violation holds", () => {
    for (const count of [2, 5, 32]) {
      const total = Array.from({ length: count }, (_, i) => heroFrameDelay(i, count)).reduce((a, b) => a + b, 0);
      expect(Math.abs(total - HERO_LOOP_MS)).toBeLessThanOrEqual(count);
      expect(heroFrameDelay(count - 1, count)).toBe(HERO_HOLD_MS);
    }
  });

  it("counts the flips of the light the loop flips", () => {
    const hero = golden();
    expect(flippedEntity(hero)).toBe("light.living_room");
    expect(flipsUpTo(hero.trace, "light.living_room", hero.violationStepIndex!)).toBeGreaterThan(10);
  });

  it("formats simulated time", () => {
    expect(simulatedTime(45_000)).toBe("45 s");
    expect(simulatedTime(600_000)).toBe("10 min");
    expect(simulatedTime(150_000)).toBe("2.5 min");
  });
});

describe("HeroReplay", () => {
  const renderHero = (hero = golden()) => render(<HeroReplay hero={hero} investigateHref="#/investigate?sample=hollow-house" layout={layout} />);

  it("plays recorded steps on its own and loops, with a Pause control", () => {
    vi.useFakeTimers();
    const hero = golden();
    const count = heroFrames(hero, layout).length;
    renderHero(hero);
    const twin = () => screen.getByRole("group", { name: /^Recorded lux loop on the Hollow House floorplan, step \d+ of \d+$/ }).getAttribute("aria-label");
    expect(twin()).toMatch(/step 1 of /);
    const pause = screen.getByRole("button", { name: "Pause" });
    expect(pause.getAttribute("aria-pressed")).toBe("true");
    act(() => {
      vi.advanceTimersByTime(heroFrameDelay(0, count) + 1);
    });
    expect(twin()).not.toMatch(/step 1 of /);
    act(() => {
      vi.advanceTimersByTime(HERO_LOOP_MS);
    });
    // A full pass later it has wrapped around and kept going.
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    const paused = twin();
    act(() => {
      vi.advanceTimersByTime(HERO_LOOP_MS * 2);
    });
    expect(twin()).toBe(paused);
    expect(screen.getByRole("button", { name: "Play" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("with reduced motion, does not play on its own and shows the violating step", () => {
    installMatchMedia(1440, true);
    vi.useFakeTimers();
    const hero = golden();
    renderHero(hero);
    const label = `Recorded lux loop on the Hollow House floorplan, step ${hero.violationStepIndex! + 1} of ${hero.trace.length}`;
    expect(screen.getByRole("group", { name: label })).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(HERO_LOOP_MS * 2);
    });
    expect(screen.getByRole("group", { name: label })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
  });

  it("states its provenance, the flip count in text, and links to the workspace", () => {
    renderHero();
    expect(screen.getByText("Hauntproof output, not an HA result · seed 42")).toBeTruthy();
    // With a finding, the flip count is stated against the rule, as the counter on the floorplan draws it.
    expect(screen.getByTestId("hero-flips").textContent).toMatch(/^light\.living_room: \d+ flips? so far, the rule allows 10 in 60 s$/);
    expect(document.body.textContent).toMatch(/The recorded trace has [\d,]+ steps and [\d,]+ flips of light\.living_room over \d+ min of simulated time\./);
    expect(screen.getByTestId("hero-caption").textContent).toMatch(/^Step 1 of [\d,]+: /);
    expect(screen.getByRole("link", { name: "Step through it yourself" }).getAttribute("href")).toBe("#/investigate?sample=hollow-house");
  });

  it("without a finding, still plays and labels itself as Hauntproof output", () => {
    const hero = parseHeroTrace({ trace: luxLoop.counterexample.trace });
    if (!hero) throw new Error("trace rejected");
    renderHero(hero);
    expect(screen.getByText("Hauntproof output, not a Home Assistant result")).toBeTruthy();
    expect(document.body.textContent).not.toContain("up to the first violation");
    expect(screen.getByTestId("hero-flips").textContent).toMatch(/^light\.living_room: \d+ of \d+ recorded flips at this step$/);
  });
});

describe("the golden file fixtures/golden/lux-loop.trace.json", () => {
  const file = () => JSON.parse(readFileSync(join(__dirname, "../../../fixtures/golden/lux-loop.trace.json"), "utf8")) as unknown;
  const parsedGolden = () => {
    const hero = parseHeroTrace(file());
    if (!hero) throw new Error("golden file rejected");
    return hero;
  };

  it("parses with its label, seed, layout and starting states, and records no finding", () => {
    const hero = parsedGolden();
    expect(hero.label).toBe("Hauntproof output, not an HA result");
    expect(hero.seed).toBe(42);
    expect(hero.trace).toHaveLength(46);
    expect(hero.layout?.areas.map((area) => area.id)).toEqual(layout.areas.map((area) => area.id));
    expect(hero.initialStates["sensor.living_room_lux"]).toBe("5");
    expect(hero.initialStates["light.living_room"]).toBe("off");
    expect(hero.finding).toBeNull();
    expect(hero.violationStepIndex).toBeNull();
  });

  it("light.living_room flips 11 times, and every flip is a frame", () => {
    const hero = parsedGolden();
    expect(flippedEntity(hero)).toBe("light.living_room");
    expect(flipsUpTo(hero.trace, "light.living_room", hero.trace.length - 1)).toBe(11);
    const frames = heroFrames(hero, hero.layout!);
    const flipSteps = hero.trace.filter((step) => step.effect?.entityId === "light.living_room").map((step) => step.index);
    expect(flipSteps).toHaveLength(11);
    for (const index of flipSteps) expect(frames).toContain(index);
    // The lux sensor's state change repeats its report, so it is never a frame of its own.
    expect(frames.some((index) => hero.trace[index].effect?.entityId === "sensor.living_room_lux")).toBe(false);
    expect(frames.at(-1)).toBe(45);
    expect(frames.length).toBeLessThanOrEqual(MAX_HERO_FRAMES);
  });

  it("the first frame shows the starting states: light off, lux sensor at 5", () => {
    vi.useFakeTimers();
    render(<HeroReplay hero={parsedGolden()} investigateHref="#/investigate?sample=hollow-house" layout={layout} />);
    const twin = screen.getByRole("group", { name: "Recorded lux loop on the Hollow House floorplan, step 1 of 46" });
    expect(twin.textContent).toContain("sensor 5 lx");
    expect(screen.getByTestId("hero-flips").textContent).toBe("light.living_room: 0 of 11 recorded flips at this step");
    expect(document.body.textContent).toContain("The recorded trace has 46 steps and 11 flips of light.living_room over 20 s of simulated time.");
  });

  it("with reduced motion, rests on the 11th flip", () => {
    installMatchMedia(1440, true);
    render(<HeroReplay hero={parsedGolden()} investigateHref="#/investigate?sample=hollow-house" layout={layout} />);
    expect(screen.getByRole("group", { name: "Recorded lux loop on the Hollow House floorplan, step 46 of 46" })).toBeTruthy();
    expect(screen.getByTestId("hero-flips").textContent).toBe("light.living_room: 11 of 11 recorded flips at this step");
  });

  it("the landing loads it from the bundled chunk", async () => {
    const sample = sampleById("hollow-house");
    if (!sample) throw new Error("hollow-house sample missing");
    render(<Landing samples={[sample]} setTheme={() => {}} theme="seance" />);
    expect(await screen.findByRole("heading", { name: "The Hollow House lux loop, replayed from a recorded counterexample" })).toBeTruthy();
    expect(screen.getByText("Hauntproof output, not an HA result · seed 42")).toBeTruthy();
  });
});

describe("projectTrace with starting states", () => {
  it("fills unchanged values from them, reads a numeric lux sensor state, and lists only changes as entities", () => {
    const trace = luxLoop.counterexample.trace;
    const projection = projectTrace(trace, layout, 0, 0, { "light.hallway": "off", "sensor.living_room_lux": "5", "light.living_room": "off" });
    const living = projection.rooms.find((room) => room.area.id === "living_room")!;
    const hallway = projection.rooms.find((room) => room.area.id === "hallway")!;
    expect(hallway.lights[0].state).toBe("off");
    expect(living.sensors[0].value).toBe(5);
    expect(living.lux).toBe(5);
    expect(projection.entities.map((entity) => entity.entityId)).not.toContain("light.hallway");
    // Without starting states the projection is unchanged.
    expect(projectTrace(trace, layout, 0, 0).rooms.find((room) => room.area.id === "hallway")!.lights[0].state).toBeNull();
  });

  it("ignores a non-numeric lux sensor state", () => {
    const projection = projectTrace(luxLoop.counterexample.trace, layout, 0, 0, { "sensor.living_room_lux": "unknown" });
    expect(projection.rooms.find((room) => room.area.id === "living_room")!.sensors[0].value).toBeNull();
  });
});

describe("Landing with and without the golden trace (Req 1.9)", () => {
  const sample = () => {
    const found = sampleById("hollow-house");
    if (!found) throw new Error("hollow-house sample missing");
    return found;
  };

  it("shows the recorded replay above the labelled explanation when the trace is bundled", () => {
    render(<Landing hero={golden()} samples={[sample()]} setTheme={() => {}} theme="seance" />);
    expect(screen.getByRole("heading", { name: "The Hollow House lux loop, replayed from a recorded counterexample" })).toBeTruthy();
    expect(screen.getByText("An explanation built from the sample's automations, not a live result.")).toBeTruthy();
  });

  it("shows only the explanation without it", () => {
    render(<Landing hero={null} samples={[sample()]} setTheme={() => {}} theme="seance" />);
    expect(screen.queryByRole("heading", { name: /replayed from a recorded counterexample/ })).toBeNull();
    expect(screen.getByText("An explanation built from the sample's automations, not a live result.")).toBeTruthy();
  });
});
