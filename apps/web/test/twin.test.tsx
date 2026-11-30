import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Finding, Layout, Monitor, TraceStep } from "@hauntproof/engine";
import { CAUSAL_CHUNK, CausalList, renderedRows } from "../src/features/replay/CausalList";
import { ReplayDrawer } from "../src/features/replay/ReplayDrawer";
import { Timeline } from "../src/features/replay/Timeline";
import { keepInView } from "../src/features/replay/Timeline";
import { nextChangeOf, Twin } from "../src/features/replay/Twin";
import { projectTrace } from "../src/features/replay/traceProjection";
import { auraOpacity, cycleEvidence, hauntedAreaOf, violatedEntity } from "../src/features/replay/twinModel";
import { GLYPH_RADIUS, glyphLabel, twinGeometry, TWIN_NARROW_WIDTH, TWIN_WIDTH } from "../src/features/replay/twinGeometry";
import { TimelinePane } from "../src/features/workspace/TimelinePane";
import { fixStub } from "../src/services/fixStub";
import { mockAssumptions, mockLayout, mockLuxLoopFinding, mockPhantomFinding } from "../src/services/mock/fixtures";
import { assertProperty, fc } from "./helpers/fc";

const idArb = fc.stringMatching(/^[a-z_]{1,10}\.[a-z0-9_]{1,16}$/);
const layoutArb: fc.Arbitrary<Layout> = fc.array(
  fc.record({
    name: fc.string({ maxLength: 20 }),
    lights: fc.uniqueArray(idArb, { maxLength: 4 }),
    luxSensors: fc.uniqueArray(idArb, { maxLength: 3 }),
    motionSensors: fc.uniqueArray(idArb, { maxLength: 3 }),
    doors: fc.uniqueArray(idArb, { maxLength: 3 }),
  }),
  { maxLength: 7 },
).map((areas) => ({
  areas: areas.map((area, index) => ({ ...area, id: `area_${index}`, lights: area.lights.map((entityId) => ({ entityId, contributionLux: 350 })) })),
}));

describe("twin geometry", () => {
  it("is deterministic, inside the viewBox, one glyph per entity, glyphs inside their room and never overlapping", () => {
    assertProperty(fc.property(layoutArb, fc.constantFrom<1 | 2>(1, 2), (layout, columns) => {
      const geometry = twinGeometry(layout, columns);
      expect(twinGeometry(structuredClone(layout), columns)).toEqual(geometry);
      expect(geometry.width).toBe(columns === 1 ? TWIN_NARROW_WIDTH : TWIN_WIDTH);
      const { house } = geometry;
      expect(house.x).toBeGreaterThanOrEqual(0);
      expect(house.x + house.width).toBeLessThanOrEqual(geometry.width);
      expect(house.y + house.height).toBeLessThanOrEqual(geometry.height);
      expect(geometry.rooms).toHaveLength(layout.areas.length);
      geometry.rooms.forEach((room, index) => {
        const area = layout.areas[index];
        expect(room.areaId).toBe(area.id);
        // Rooms tile the inside of the house outline.
        expect(room.x).toBeGreaterThanOrEqual(house.x);
        expect(room.x + room.width).toBeLessThanOrEqual(house.x + house.width + 1e-9);
        expect(room.y + room.height).toBeLessThanOrEqual(house.y + house.height);
        expect(room.glyphs.map((g) => g.entityId)).toEqual([...area.lights.map((l) => l.entityId), ...area.luxSensors, ...area.motionSensors, ...area.doors]);
        for (const glyph of room.glyphs) {
          expect(glyph.cx - GLYPH_RADIUS).toBeGreaterThanOrEqual(room.x);
          expect(glyph.cx + GLYPH_RADIUS).toBeLessThanOrEqual(room.x + room.width);
          expect(glyph.cy - GLYPH_RADIUS).toBeGreaterThanOrEqual(room.y);
          expect(glyph.cy + GLYPH_RADIUS + 32).toBeLessThanOrEqual(room.y + room.height);
        }
        const centres = new Set(room.glyphs.map((g) => `${g.cx},${g.cy}`));
        expect(centres.size).toBe(room.glyphs.length);
      });
    }));
  });

  it("glyph labels drop the domain and the room prefix, and stay short", () => {
    expect(glyphLabel("sensor.living_room_lux", "living_room", "lux_sensor")).toBe("lux");
    expect(glyphLabel("light.living_room", "living_room", "light")).toBe("light");
    expect(glyphLabel("binary_sensor.front_door", "front_porch", "door")).toBe("front_door");
    expect(glyphLabel("light.a_very_long_entity_name", "x", "light")).toBe("a_very_lon…");
    assertProperty(fc.property(idArb, fc.stringMatching(/^[a-z_]{1,10}$/), (entityId, areaId) => {
      const label = glyphLabel(entityId, areaId, "light");
      expect(label.length).toBeGreaterThan(0);
      expect(label.length).toBeLessThanOrEqual(11);
    }));
  });

  it("aura opacity is bounded and absent without a lux value", () => {
    assertProperty(fc.property(fc.double({ noNaN: true, min: -1e6, max: 1e6 }), (lux) => {
      const opacity = auraOpacity(lux, mockAssumptions);
      expect(opacity).not.toBeNull();
      expect(opacity!).toBeGreaterThanOrEqual(0.04);
      expect(opacity!).toBeLessThanOrEqual(0.4);
    }));
    expect(auraOpacity(null, mockAssumptions)).toBeNull();
    expect(auraOpacity(355, mockAssumptions)!).toBeGreaterThan(auraOpacity(5, mockAssumptions)!);
  });
});

const finding = mockLuxLoopFinding(42);
const trace = finding.counterexample.trace;

function renderTwin(index: number, overrides: { finding?: Finding | null; layout?: Layout; onSelectStep?: (i: number) => void } = {}) {
  const f = overrides.finding === undefined ? finding : overrides.finding;
  const t = f?.counterexample.trace ?? [];
  const layout = overrides.layout ?? mockLayout;
  return render(<Twin assumptions={mockAssumptions} finding={f} label="Haunted twin" layout={layout} onSelectStep={overrides.onSelectStep} projection={projectTrace(t, layout, index, f?.violation.stepIndex ?? 0)} trace={t} />);
}

describe("Twin", () => {
  it("one labelled room per area and one labelled glyph per entity", () => {
    renderTwin(0);
    const svg = screen.getByRole("group", { name: "Haunted twin" });
    expect(within(svg).getByRole("group", { name: /^Living room, / })).toBeTruthy();
    expect(within(svg).getByRole("img", { name: /^light\.living_room, light: / })).toBeTruthy();
    expect(within(svg).getByRole("img", { name: /^sensor\.living_room_lux, lux sensor: / })).toBeTruthy();
    expect(within(svg).getByRole("img", { name: /^binary_sensor\.living_room_motion, motion sensor: on, changed at this step/ })).toBeTruthy();
  });

  it("state and lux come from the trace prefix, with old and new lux as text", () => {
    renderTwin(1);
    expect(screen.getByRole("img", { name: "light.living_room, light: on, changed at this step" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Living room, lux 5 → 355 at this step" })).toBeTruthy();
    expect(screen.getByTestId("twin-caption").textContent).toContain("Lux in living_room: 5 → 355 lx");
    expect(screen.getByTestId("lux-aura")).toBeTruthy();
  });

  it("the sensor ring appears only on the step where that sensor reports", () => {
    renderTwin(2);
    expect(screen.getByRole("img", { name: "sensor.living_room_lux, lux sensor: 355, reports at this step" })).toBeTruthy();
    renderTwin(3);
    expect(screen.getAllByRole("img", { name: /^sensor\.living_room_lux/ })[1].getAttribute("aria-label")).toBe("sensor.living_room_lux, lux sensor: 355");
  });

  it("the active automation edge matches the step's cause and is repeated as text", () => {
    const { unmount } = renderTwin(2);
    expect(screen.queryByTestId("active-edge")).toBeNull();
    unmount();
    renderTwin(3);
    expect(within(screen.getByTestId("active-edge")).getByText("bright-light-off")).toBeTruthy();
    expect(screen.getByTestId("twin-caption").textContent).toContain("bright-light-off ran, caused by sensor.living_room_lux, and changed light.living_room.");
  });

  it("no layout state is the caller's job, but an empty layout renders without rooms", () => {
    renderTwin(0, { layout: { areas: [] } });
    expect(screen.getByRole("group", { name: "Haunted twin" }).querySelectorAll("[data-area]")).toHaveLength(0);
  });

  it("entity IDs and names are text nodes, never markup", () => {
    const hostile: Layout = { areas: [{ id: "x", name: "<img src=x onerror=alert(1)>", lights: [{ entityId: "light.<script>", contributionLux: 1 }], luxSensors: [], motionSensors: [], doors: [] }] };
    const { container } = renderTwin(0, { finding: null, layout: hostile });
    expect(container.querySelector("img, script")).toBeNull();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
  });

  it("no gradient, filter, animation or inline style in either theme", () => {
    for (const theme of ["seance", "daylight"]) {
      document.documentElement.dataset.theme = theme;
      const { container, unmount } = renderTwin(5);
      const svg = container.querySelector("svg[role='group']")!;
      expect(svg.querySelector("linearGradient, radialGradient, filter, animate, animateTransform, animateMotion, pattern")).toBeNull();
      expect(svg.querySelector("[style]")).toBeNull();
      expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      unmount();
    }
  });

  it("a glyph button jumps to the next change of its entity, wrapping round", () => {
    const onSelectStep = vi.fn();
    renderTwin(21, { onSelectStep });
    const light = screen.getByRole("button", { name: /^light\.living_room, light: .*Jump to its next change\.$/ });
    fireEvent.keyDown(light, { key: "Enter" });
    expect(onSelectStep).toHaveBeenCalledWith(1);
    expect(nextChangeOf(trace, "light.living_room", 1)).toBe(3);
    expect(nextChangeOf(trace, "light.nowhere", 0)).toBe(-1);
  });
});

describe("Twin per ghost class", () => {
  const withMonitor = (monitor: Monitor | "oscillation" | "runaway_loop", ghostClass: Finding["ghostClass"]): Finding => ({ ...finding, ghostClass, violation: { ...finding.violation, monitor } });
  const response: Monitor = { kind: "Response", trigger: [{ kind: "is", entityId: "binary_sensor.living_room_motion", state: "on", negated: false }], required: { entityId: "light.living_room", state: "on" }, withinMs: 10_000, sentence: "WHEN ..." };

  it("poltergeist (Stability) counts flips against the rule's limit", () => {
    renderTwin(21);
    expect(screen.getByTestId("cycle-counter").textContent).toBe("flips 11 / max 10");
    expect(screen.getByTestId("twin-caption").textContent).toContain("light.living_room: 11 flips so far, the rule allows 10 in 60 s");
    expect(cycleEvidence(finding, trace, 1)?.flips).toBe(1);
  });

  it("poltergeist (built-in oscillation) counts flips without a rule limit", () => {
    renderTwin(21, { finding: withMonitor("oscillation", "poltergeist") });
    expect(screen.getByTestId("cycle-counter").textContent).toBe("flips 11");
  });

  it.each([
    ["phantom", mockPhantomFinding(42)],
    ["runaway", withMonitor("runaway_loop", "runaway")],
    ["unmet_response", withMonitor(response, "unmet_response")],
  ] as const)("%s shows no cycle counter, and still names every room and glyph", (_, ghost) => {
    renderTwin(ghost.violation.stepIndex, { finding: ghost });
    expect(screen.queryByTestId("cycle-counter")).toBeNull();
    expect(screen.getByRole("group", { name: /^Living room, / })).toBeTruthy();
    expect(screen.getAllByRole("img").length).toBe(3);
  });
});

describe("Timeline and causal list", () => {
  const controls = { playing: false, reducedMotion: false, onPlay: vi.fn(), onPause: vi.fn(), onStep: vi.fn(), onHome: vi.fn(), onEnd: vi.fn() };

  it("one marker per step in trace order, each with channel, time and event text", () => {
    const onSelectStep = vi.fn();
    render(<Timeline controls={controls} onSelectStep={onSelectStep} projection={projectTrace(trace, mockLayout, 3, 21)} trace={trace} />);
    const markers = screen.getAllByTestId("timeline-marker");
    expect(markers).toHaveLength(trace.length);
    expect(markers[2].getAttribute("aria-label")).toBe("Step 3, 2.000 s, Sensor: sensor.living_room_lux reports 355");
    expect(markers[21].getAttribute("aria-label")).toMatch(/, first violation$/);
    expect(markers[3].getAttribute("aria-current")).toBe("step");
    fireEvent.click(markers[7]);
    expect(onSelectStep).toHaveBeenCalledWith(7);
    expect(screen.getByRole("slider", { name: "Trace step" }).getAttribute("aria-valuetext")).toBe("Step 4 of 22, 2.000 s, light.living_room: on → off");
  });

  it("the causal list marks the violation with its sentence only on that step", () => {
    render(<CausalList finding={finding} onSelectStep={vi.fn()} projection={projectTrace(trace, mockLayout, 0, 21)} trace={trace} />);
    const rows = screen.getAllByTestId("causal-row");
    expect(rows.filter((row) => row.textContent?.includes("First violation:"))).toEqual([rows[21]]);
  });
});

describe("replay drawer with the twin", () => {
  const renderDrawer = (props: Partial<Parameters<typeof ReplayDrawer>[0]> = {}) => render(
    <ReplayDrawer caseLabel="Ghost 01" finding={finding} fix={{ service: fixStub, ir: { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] }, spec: "", yaml: "", budget: { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 } }} initialTab="replay" isMock={false} layout={mockLayout} onClose={() => {}} {...props} />,
  );

  it("twin, timeline, slider and causal list follow one selected step", () => {
    renderDrawer();
    fireEvent.click(screen.getAllByTestId("timeline-marker")[5]);
    expect(screen.getAllByTestId("causal-row")[5].getAttribute("aria-current")).toBe("step");
    expect(screen.getByRole("group", { name: "Haunted twin at step 6 of 22" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^binary_sensor\.living_room_motion, .*Jump to its next change\.$/ }));
    expect(screen.getAllByTestId("causal-row")[0].getAttribute("aria-current")).toBe("step");
    expect((screen.getByRole("slider", { name: "Trace step" }) as HTMLInputElement).value).toBe("0");
  });

  it("opens at the given step and reports every selection", () => {
    const onIndexChange = vi.fn();
    renderDrawer({ initialIndex: 9, onIndexChange });
    expect(screen.getAllByTestId("causal-row")[9].getAttribute("aria-current")).toBe("step");
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(onIndexChange).toHaveBeenLastCalledWith(10);
  });

  it("an out-of-range initial step is clamped to the last step", () => {
    renderDrawer({ initialIndex: 500 });
    expect(screen.getAllByTestId("causal-row")[21].getAttribute("aria-current")).toBe("step");
  });

  it("no layout: no twin, and the text state and causal chain remain", () => {
    renderDrawer({ layout: null });
    expect(screen.queryByRole("group", { name: /^Haunted twin/ })).toBeNull();
    expect(screen.getByText("Layout unavailable. The causal chain below has every step.")).toBeTruthy();
    expect(screen.getAllByTestId("timeline-marker")).toHaveLength(22);
  });
});

describe("timeline pane", () => {
  it("markers open the replay at their step; the Open button opens it without one", () => {
    const onOpen = vi.fn();
    render(<TimelinePane finding={finding} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: /^Open the replay of Ghost 01 at step 4, 2\.000 s:/ }));
    expect(onOpen).toHaveBeenLastCalledWith(finding, 3);
    fireEvent.click(screen.getByRole("button", { name: "Open the replay of Ghost 01, 22 events" }));
    expect(onOpen).toHaveBeenLastCalledWith(finding);
  });
});

describe("real explorer traces (no modelled lux on the steps)", () => {
  // The M4 explorer records sensor reports but not TraceStep.lux, so the twin falls back to the sensor.
  const withoutLux: Finding = { ...finding, counterexample: { ...finding.counterexample, trace: trace.map(({ lux: _lux, ...step }) => step) } };
  const bareTrace = withoutLux.counterexample.trace;

  it("the haunted room comes from the violated entity's area, not from lux steps", () => {
    expect(violatedEntity(withoutLux)).toBe("light.living_room");
    expect(hauntedAreaOf(withoutLux, mockLayout)).toBe("living_room");
    expect(hauntedAreaOf(withoutLux, { areas: [] })).toBeNull();
    expect(hauntedAreaOf(null, mockLayout)).toBeNull();
  });

  it("room lux falls back to the latest sensor report and says so", () => {
    const before = projectTrace(bareTrace, mockLayout, 1, 21).rooms[0];
    expect(before.lux).toBeNull();
    expect(before.luxSource).toBeNull();
    const after = projectTrace(bareTrace, mockLayout, 2, 21).rooms[0];
    expect(after.lux).toBe(355);
    expect(after.luxSource).toBe("sensor");
    expect(projectTrace(trace, mockLayout, 2, 21).rooms[0].luxSource).toBe("model");
    render(<Twin assumptions={mockAssumptions} finding={withoutLux} label="Haunted twin" layout={mockLayout} projection={projectTrace(bareTrace, mockLayout, 2, 21)} trace={bareTrace} />);
    expect(screen.getByRole("group", { name: "Living room, sensor reports 355 lx" })).toBeTruthy();
    expect(screen.getByTestId("haunted-room")).toBeTruthy();
  });

  it("keepInView scrolls the rail only when the marker is outside it", () => {
    const rail = { scrollLeft: 0, clientWidth: 220 } as HTMLElement;
    keepInView(rail, 100, 22);
    expect(rail.scrollLeft).toBe(0);
    keepInView(rail, 1000, 22);
    expect(rail.scrollLeft).toBe(1000 + 44 - 220);
    keepInView(rail, 44, 22);
    expect(rail.scrollLeft).toBe(22);
  });
});

describe("replay drawer on a long trace", () => {
  it("Violation selects the first violating step and is disabled there", () => {
    render(<ReplayDrawer caseLabel="Ghost 01" finding={finding} fix={{ service: fixStub, ir: { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] }, spec: "", yaml: "", budget: { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 } }} initialTab="replay" isMock={false} layout={mockLayout} onClose={() => {}} />);
    const jump = screen.getByRole("button", { name: "Go to the first violation, step 22" });
    fireEvent.click(jump);
    expect(screen.getAllByTestId("causal-row")[21].getAttribute("aria-current")).toBe("step");
    expect((jump as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("region", { name: "Causal chain, 22 steps" })).toBeTruthy();
  });
});

describe("causal list on a long trace", () => {
  // A 1,205-step trace like the real 10-minute lux loop: the mock steps repeated, re-indexed, time non-decreasing.
  const long: TraceStep[] = Array.from({ length: 1205 }, (_, i) => ({ ...trace[i % trace.length], index: i, time: Math.floor(i / trace.length) * 20_000 + trace[i % trace.length].time }));
  const longFinding: Finding = { ...finding, violation: { ...finding.violation, stepIndex: 48 }, counterexample: { ...finding.counterexample, trace: long } };

  it("renderedRows covers one chunk, the selected step and the violation, never more than the trace", () => {
    assertProperty(fc.property(fc.integer({ min: 1, max: 5000 }), fc.nat(), fc.nat(), fc.nat(), (length, a, b, current) => {
      const selected = a % length;
      const violation = b % length;
      const rows = renderedRows(length, selected, violation, current);
      expect(rows).toBeLessThanOrEqual(length);
      expect(rows).toBeGreaterThan(Math.min(length - 1, Math.max(selected, violation)));
      expect(rows).toBeGreaterThanOrEqual(Math.min(length, CAUSAL_CHUNK));
    }));
  });

  it("renders one chunk first, then more on request, and always the selected step", () => {
    const onSelectStep = vi.fn();
    const { rerender } = render(<CausalList finding={longFinding} onSelectStep={onSelectStep} projection={projectTrace(long, mockLayout, 0, 48)} trace={long} />);
    expect(screen.getAllByTestId("causal-row")).toHaveLength(CAUSAL_CHUNK);
    expect(screen.getByText(`Showing steps 1 to ${CAUSAL_CHUNK} of 1205. The trace continues to ${(long[1204].time / 1000).toFixed(3)} s.`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Show ${CAUSAL_CHUNK} more steps` }));
    expect(screen.getAllByTestId("causal-row")).toHaveLength(2 * CAUSAL_CHUNK);
    rerender(<CausalList finding={longFinding} onSelectStep={onSelectStep} projection={projectTrace(long, mockLayout, 1204, 48)} trace={long} />);
    expect(screen.getAllByTestId("causal-row")).toHaveLength(1205);
    expect(screen.getAllByTestId("causal-row")[1204].getAttribute("aria-current")).toBe("step");
    expect(screen.queryByRole("button", { name: /^Show \d+ more/ })).toBeNull();
  });
});
