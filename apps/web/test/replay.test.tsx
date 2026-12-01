import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TraceStep } from "@hauntproof/engine";
import { REPLAY_IDLE, playbackDelay, replayReducer, type ReplayAction, type ReplayState } from "../src/features/replay/replayReducer";
import { ReplayDrawer } from "../src/features/replay/ReplayDrawer";
import { checkTrace, projectTrace } from "../src/features/replay/traceProjection";
import { fixStub } from "../src/services/fixStub";
import { mockLayout, mockLuxLoopFinding } from "../src/services/mock/fixtures";
import { assertProperty, fc } from "./helpers/fc";
import { installMatchMedia } from "./setup";

afterEach(() => {
  vi.useRealTimers();
});

const ENTITIES = ["light.living_room", "binary_sensor.living_room_motion", "sensor.living_room_lux", "light.entry"];

/** Valid traces: indexed in order with non-decreasing time. */
const traceArb: fc.Arbitrary<TraceStep[]> = fc.array(
  fc.record({
    gap: fc.nat(120_000),
    entity: fc.constantFrom(...ENTITIES),
    state: fc.constantFrom("on", "off"),
    report: fc.option(fc.nat(1000), { nil: undefined }),
    lux: fc.option(fc.nat(1000), { nil: undefined }),
  }),
  { minLength: 1, maxLength: 25 },
).map((items) => {
  let time = 0;
  return items.map((item, index): TraceStep => {
    time += item.gap;
    return item.report !== undefined
      ? { index, time, channel: "sensor", event: { kind: "SensorReport", entityId: "sensor.living_room_lux", value: item.report } }
      : {
        index,
        time,
        channel: "automation",
        event: { kind: "StateChanged", entityId: item.entity, old: null, new: item.state },
        effect: { entityId: item.entity, old: null, new: item.state },
        ...(item.lux !== undefined ? { lux: { area: "living_room", old: 0, new: item.lux } } : {}),
      };
  });
});

const actionArb: fc.Arbitrary<ReplayAction> = fc.oneof(
  fc.constant({ type: "play" } as const),
  fc.constant({ type: "pause" } as const),
  fc.constantFrom({ type: "step", delta: 1 } as const, { type: "step", delta: -1 } as const),
  fc.constant({ type: "home" } as const),
  fc.constant({ type: "end" } as const),
  fc.integer({ min: -5, max: 40 }).map((index) => ({ type: "select", index }) as const),
  fc.nat(60).map((token) => ({ type: "tick", token }) as const),
  fc.boolean().map((value) => ({ type: "reducedMotion", value }) as const),
);

/** Ticks that use the live token, so playback actually advances. */
const run = (state: ReplayState, actions: ReplayAction[]) =>
  actions.reduce<ReplayState[]>((states, action) => {
    const previous = states[states.length - 1];
    const live = action.type === "tick" && action.token % 2 === 0 && "token" in previous ? { type: "tick" as const, token: previous.token } : action;
    return [...states, replayReducer(previous, live)];
  }, [state]);

describe("replay properties", () => {
  // Feature: haunted-twin-ui, Property: the selected index always stays within the trace
  it("selected index stays within trace bounds for any action sequence", () => {
    assertProperty(fc.property(traceArb, fc.array(actionArb, { maxLength: 40 }), (trace, actions) => {
      const opened = replayReducer(REPLAY_IDLE, { type: "open", trace, violationStepIndex: trace.length - 1, reducedMotion: false });
      for (const state of run(opened, actions)) {
        if (!("index" in state)) continue;
        expect(state.index).toBeGreaterThanOrEqual(0);
        expect(state.index).toBeLessThan(trace.length);
        expect(Number.isInteger(state.index)).toBe(true);
      }
    }));
  });

  // Feature: haunted-twin-ui, Property: folding a trace prefix is deterministic
  it("projection is deterministic and does not mutate its input", () => {
    assertProperty(fc.property(traceArb, fc.nat(30), (trace, index) => {
      const frozen = structuredClone(trace);
      const a = projectTrace(trace, mockLayout, index, 0);
      const b = projectTrace(structuredClone(trace), structuredClone(mockLayout), index, 0);
      expect(a).toEqual(b);
      expect(trace).toEqual(frozen);
    }));
  });

  // Feature: haunted-twin-ui, Property: selecting the same index from any view gives the same projection
  it("reaching an index by any path gives the same projection", () => {
    assertProperty(fc.property(traceArb, fc.array(actionArb, { maxLength: 30 }), (trace, actions) => {
      const opened = replayReducer(REPLAY_IDLE, { type: "open", trace, violationStepIndex: 0, reducedMotion: false });
      const final = run(opened, actions).at(-1)!;
      if (!("index" in final)) return;
      const direct = replayReducer(opened, { type: "select", index: final.index });
      expect("index" in direct && direct.index).toBe(final.index);
      expect(projectTrace(trace, mockLayout, final.index, 0)).toEqual(projectTrace(trace, mockLayout, "index" in direct ? direct.index : -1, 0));
      // The projection equals a fold of exactly the prefix.
      const prefix = trace.slice(0, final.index + 1);
      const lastLight = [...prefix].reverse().find((s) => s.effect?.entityId === "light.living_room");
      expect(projectTrace(trace, mockLayout, final.index, 0).rooms[0].lights[0].state).toBe(lastLight?.effect?.new ?? null);
    }));
  });

  // Feature: haunted-twin-ui, Property: reduced motion steps discretely and never auto-plays
  it("with reduced motion the replay never plays and moves at most one step per step action", () => {
    assertProperty(fc.property(traceArb, fc.array(actionArb.filter((a) => a.type !== "reducedMotion"), { maxLength: 40 }), (trace, actions) => {
      const opened = replayReducer(REPLAY_IDLE, { type: "open", trace, violationStepIndex: 0, reducedMotion: true });
      const states = run(opened, actions);
      states.forEach((state, i) => {
        expect(state.status).not.toBe("playing");
        const action = actions[i - 1];
        const previous = states[i - 1];
        if (i > 0 && "index" in state && "index" in previous && (action.type === "step" || action.type === "tick" || action.type === "play" || action.type === "pause")) {
          expect(Math.abs(state.index - previous.index)).toBeLessThanOrEqual(1);
        }
      });
    }));
  });

  it("playback delay follows simulated time within fixed bounds", () => {
    assertProperty(fc.property(traceArb, fc.nat(30), (trace, i) => {
      const delay = playbackDelay(trace, Math.min(i, trace.length - 1));
      expect(delay).toBeGreaterThanOrEqual(450);
      expect(delay).toBeLessThanOrEqual(4000);
    }));
  });
});

const step = (index: number, time: number): TraceStep => ({ index, time, channel: "env", event: { kind: "EnvCommand", command: { kind: "Motion", area: "living_room", on: true } } });

describe("replay units", () => {
  it.each([
    ["an empty trace", [], 0, /no steps/],
    ["an invalid violation index", [step(0, 0)], 3, /outside/],
    ["out-of-order indexes", [step(0, 0), step(2, 5)], 0, /numbered in order/],
    ["time going backwards", [step(0, 10), step(1, 5)], 0, /backwards/],
  ] as const)("rejects %s", (_, trace, violation, reason) => {
    const check = checkTrace(trace, violation);
    expect(check.ok).toBe(false);
    expect(!check.ok && check.reason).toMatch(reason);
    expect(replayReducer(REPLAY_IDLE, { type: "open", trace, violationStepIndex: violation, reducedMotion: false }).status).toBe("failed");
  });

  it("missing layout: no rooms, but every changed entity is listed", () => {
    const finding = mockLuxLoopFinding(42);
    const p = projectTrace(finding.counterexample.trace, null, 3, 21);
    expect(p.rooms).toEqual([]);
    expect(p.entities).toEqual([{ entityId: "binary_sensor.living_room_motion", state: "on" }, { entityId: "light.living_room", state: "off" }]);
    expect(p.lux).toEqual({ living_room: 5 });
  });

  it("playing reaches the final step, completes, and a stale tick is ignored", () => {
    const trace = mockLuxLoopFinding(42).counterexample.trace;
    let state = replayReducer(REPLAY_IDLE, { type: "open", trace, violationStepIndex: 21, reducedMotion: false });
    state = replayReducer(state, { type: "play" });
    const staleToken = "token" in state ? state.token - 1 : -1;
    expect(replayReducer(state, { type: "tick", token: staleToken })).toBe(state);
    while (state.status === "playing") state = replayReducer(state, { type: "tick", token: state.token });
    expect(state).toMatchObject({ status: "complete", index: 21 });
    expect(replayReducer(state, { type: "play" })).toMatchObject({ status: "playing", index: 0 });
  });

  it("the timer is cleared on close, so nothing fires after unmount", () => {
    vi.useFakeTimers();
    // Hand-rolled recorders, not vi.spyOn: restoreMocks would restore a spy to the fake setTimeout after
    // useRealTimers, leaving every later timer in this file on a clock nobody advances.
    const fakeSet = window.setTimeout;
    const fakeClear = window.clearTimeout;
    const set: Array<{ id: number; delay: number }> = [];
    const cleared = new Set<number>();
    window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = fakeSet(handler, delay, ...args);
      set.push({ id: Number(id), delay: Number(delay ?? 0) });
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id !== undefined) cleared.add(Number(id));
      fakeClear(id);
    }) as typeof window.clearTimeout;
    try {
      const finding = mockLuxLoopFinding(42);
      const { unmount } = render(<ReplayDrawer caseLabel="Ghost 01" finding={finding} fix={{ service: fixStub, ir: { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] }, spec: "", yaml: "", budget: { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 } }} initialTab="replay" isMock layout={mockLayout} onClose={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Play" }));
      act(() => vi.advanceTimersByTime(450));
      expect(screen.getByText("step 2 of 22")).toBeTruthy();
      unmount();
      // Every playback timer (delay of at least 450 ms) was cleared.
      const playback = set.filter((timer) => timer.delay >= 450).map((timer) => timer.id);
      expect(playback.length).toBeGreaterThan(1);
      expect(playback.filter((id) => !cleared.has(id))).toEqual([]);
    } finally {
      window.setTimeout = fakeSet;
      window.clearTimeout = fakeClear;
    }
  });
});

describe("replay drawer", () => {
  const renderDrawer = (overrides: Partial<Parameters<typeof ReplayDrawer>[0]> = {}) => render(
    <ReplayDrawer caseLabel="Ghost 01" finding={mockLuxLoopFinding(42)} fix={{ service: fixStub, ir: { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] }, spec: "", yaml: "", budget: { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 } }} initialTab="replay" isMock={false} layout={mockLayout} onClose={() => {}} {...overrides} />,
  );

  it("one causal row per step, synchronised with the slider and the room state", () => {
    renderDrawer();
    const rows = screen.getAllByTestId("causal-row");
    expect(rows).toHaveLength(22);
    fireEvent.click(rows[3]);
    expect(rows[3].getAttribute("aria-current")).toBe("step");
    const slider = screen.getByRole("slider", { name: "Trace step" });
    expect(slider.getAttribute("aria-valuetext")).toBe("Step 4 of 22, 2.000 s, light.living_room: on → off");
    const room = screen.getByRole("group", { name: "Room state at the selected step" });
    expect(within(room).getByText("5 lx (modelled)")).toBeTruthy();
    fireEvent.change(slider, { target: { value: "21" } });
    expect(rows[21].getAttribute("aria-current")).toBe("step");
    expect(within(rows[21]).getByText(/First violation:/)).toBeTruthy();
  });

  it("why sections show trigger, conditions with results, outcome and cause", () => {
    renderDrawer();
    const row = screen.getAllByTestId("causal-row")[5];
    expect(within(row).getByText(/trigger 2: numeric_state sensor.living_room_lux crossed below 50/)).toBeTruthy();
    expect(within(row).getByText("✓ passed")).toBeTruthy();
    expect(within(row).getByText(/Outcome: run started · caused by step 5/)).toBeTruthy();
  });

  it.each([[true, 1], [false, 0], [undefined, 0]] as const)("locallyMinimal %s shows the badge %i times", (minimal, count) => {
    const finding = mockLuxLoopFinding(42);
    renderDrawer({ finding: { ...finding, counterexample: { ...finding.counterexample, locallyMinimal: minimal } } });
    expect(screen.queryAllByTestId("minimal-badge")).toHaveLength(count);
  });

  it("malformed trace: an error, and the finding title stays visible", () => {
    const finding = mockLuxLoopFinding(42);
    renderDrawer({ finding: { ...finding, violation: { ...finding.violation, stepIndex: 99 } } });
    expect(screen.getByRole("alert").textContent).toMatch(/outside the 22-step trace/);
    expect(screen.getByRole("dialog", { name: finding.title })).toBeTruthy();
  });

  it("no layout: labelled state and a usable causal chain", () => {
    renderDrawer({ layout: null });
    expect(screen.getByText("Layout unavailable. The causal chain below has every step.")).toBeTruthy();
    expect(screen.getAllByTestId("causal-row")).toHaveLength(22);
  });

  it("reduced motion removes Play and keeps manual stepping", () => {
    installMatchMedia(1440, true);
    renderDrawer();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(screen.getByText("step 2 of 22")).toBeTruthy();
  });

  it("tabs switch with arrow keys and the Fix tab says when fixes are unavailable", async () => {
    renderDrawer();
    const dialog = await screen.findByRole("dialog");
    // Base UI moves initial focus into the drawer after mount; take over only once it has.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    const replayTab = screen.getByRole("tab", { name: "Replay" });
    replayTab.focus();
    fireEvent.keyDown(replayTab, { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Fix" }).getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByText("Fixes are not available in this build yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /re-run/i })).toBeNull();
  });
});
