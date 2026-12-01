import { fireEvent, render, screen, within } from "@testing-library/react";
import { annotateCounterexample, collectKnownEntities, explore, parseAutomations, parseHouseSpec, type Finding, type IR, type Layout, type TraceAnnotation } from "@hauntproof/engine";
import { beforeAll, describe, expect, it } from "vitest";
import { buildReport, isReport, reportJson, reportMarkdown } from "../src/features/export/exportReport";
import { ReplayDrawer } from "../src/features/replay/ReplayDrawer";
import { replayReducer, type ReplayState } from "../src/features/replay/replayReducer";
import { annotateProjection, projectTrace } from "../src/features/replay/traceProjection";
import { parseLayout, sampleById } from "../src/samples";
import { fixStub } from "../src/services/fixStub";

/**
 * M6 in the replay: the engine's annotation drives the causal rows, the twin
 * caption and room lux; playback stops at the violation. Everything here is
 * recorded from the real explorer and annotator on the Hollow House, seed 42.
 */
let ir: IR;
let layout: Layout;
let luxLoop: Finding;
let annotation: TraceAnnotation;

beforeAll(() => {
  const sample = sampleById("hollow-house");
  const parsed = sample ? parseLayout(sample.layout) : null;
  if (!sample || !parsed) throw new Error("hollow-house sample missing");
  layout = parsed;
  ir = parseAutomations(sample.yaml);
  const result = explore({ ir, layout, monitors: parseHouseSpec(sample.spec, collectKnownEntities(ir, layout)).monitors });
  if (!result.ok) throw new Error("explore failed");
  luxLoop = result.result.findings.find((f) => f.ghostClass === "poltergeist")!;
  const annotated = annotateCounterexample({ ir, layout, counterexample: luxLoop.counterexample });
  if (!annotated.ok) throw new Error(`annotate failed: ${annotated.error.code}`);
  annotation = annotated.annotation;
});

const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const renderDrawer = (entry: Parameters<typeof ReplayDrawer>[0]["annotation"]) => render(
  <ReplayDrawer annotation={entry} caseLabel="Ghost 02" finding={luxLoop} fix={{ service: fixStub, ir, spec: "", yaml: "", budget: BUDGET }} initialIndex={luxLoop.violation.stepIndex} initialTab="replay" isMock={false} layout={layout} onClose={() => {}} />,
);

describe("playback stops at the first violation", () => {
  const open = (length: number, violation: number): ReplayState => replayReducer({ status: "idle" }, { type: "open", trace: Array.from({ length }, (_, index) => ({ index, time: index * 1000, channel: "env", event: { kind: "EnvCommand", command: { kind: "Advance", deltaMs: 1000 } } })), violationStepIndex: violation, reducedMotion: false });
  const playToRest = (state: ReplayState) => {
    let next = replayReducer(state, { type: "play" });
    for (let i = 0; i < 2000 && next.status === "playing"; i += 1) next = replayReducer(next, { type: "tick", token: (next as { token: number }).token });
    return next;
  };

  it("from the start it pauses on the violation; Play again runs to the end", () => {
    const first = playToRest(open(1205, 48));
    expect(first).toMatchObject({ status: "paused", index: 48 });
    expect(playToRest(first)).toMatchObject({ status: "complete", index: 1204 });
  });

  it("from past the violation it runs to the end", () => {
    const later = replayReducer(open(1205, 48), { type: "select", index: 100 });
    expect(playToRest(later)).toMatchObject({ status: "complete", index: 1204 });
  });

  it("a violation on the last step completes there", () => {
    expect(playToRest(open(7, 6))).toMatchObject({ status: "complete", index: 6 });
  });
});

describe("annotated replay", () => {
  it("the lux-loop violation is at step 49 of 1,205", () => {
    expect(luxLoop.counterexample.trace).toHaveLength(1205);
    expect(luxLoop.violation.stepIndex).toBe(48);
    expect(annotation.violation.stepIndex).toBe(48);
  });

  it("causal rows read the engine's lines, with trigger and condition values", () => {
    renderDrawer({ ok: true, annotation });
    const rows = screen.getAllByTestId("causal-row");
    expect(rows[7].textContent).toContain(annotation.steps[7].line);
    // Step 8: the dark-motion rule fired on the lux report; the condition shows the value it checked.
    expect(rows[7].textContent).toMatch(/✓ passed .*\(was /);
    expect(rows[48].textContent).toContain("Violates the rule: flip 11 of 10 allowed in 1 minute");
  });

  it("the twin caption counts flips as the monitor does, inside the window", () => {
    renderDrawer({ ok: true, annotation });
    expect(screen.getByTestId("twin-caption").textContent).toContain("light.living_room: 11 flips in the last 60 s, 10 allowed");
  });

  it("room lux comes from the model, labelled as such", () => {
    const projection = annotateProjection(projectTrace(luxLoop.counterexample.trace, layout, 48, 48), annotation.steps[48]);
    const living = projection.rooms.find((room) => room.area.id === "living_room")!;
    expect(living).toMatchObject({ lux: annotation.steps[48].roomLux.living_room, luxSource: "model" });
    renderDrawer({ ok: true, annotation });
    const room = screen.getByRole("group", { name: "Room state at the selected step" });
    expect(within(room).getByText(`${annotation.steps[48].roomLux.living_room} lx (modelled)`)).toBeTruthy();
  });

  it("without an annotation it says why and falls back to the raw trace", () => {
    renderDrawer({ ok: false, reason: "Replaying the counterexample diverged at step 3, so the steps have no explanations." });
    expect(screen.getByRole("note").textContent).toBe("Replaying the counterexample diverged at step 3, so the steps have no explanations. The raw trace is shown instead.");
    // Raw labels, chunked as before (the first 150 of 1,205 rows).
    const rows = screen.getAllByTestId("causal-row");
    expect(rows).toHaveLength(150);
    expect(rows[0].textContent).toContain("Daylight in living_room set to dark");
    expect(rows[0].textContent).not.toContain(annotation.steps[0].line);
  });

});

describe("reports carry the explanations (report format 2)", () => {
  const report = () => {
    const sample = sampleById("hollow-house")!;
    const result = explore({ ir, layout, monitors: parseHouseSpec(sample.spec, collectKnownEntities(ir, layout)).monitors });
    if (!result.ok) throw new Error("explore failed");
    const annotations = Object.fromEntries(result.result.findings.map((finding) => {
      const annotated = annotateCounterexample({ ir, layout, counterexample: finding.counterexample });
      return [finding.id, annotated.ok ? { ok: true as const, annotation: annotated.annotation } : { ok: false as const, reason: "x" }];
    }));
    return { result: result.result, built: buildReport(result.result, false, annotations) };
  };

  it("Markdown lists the lux loop up to its violation in the engine's words, and says how much it left out", () => {
    const { built } = report();
    const text = reportMarkdown(built);
    const loop = built.findings.find((f) => f.ghostClass === "poltergeist")!;
    expect(text).toContain("Causal steps, up to the first violation (explanations from the engine):");
    expect(text).toContain(`49. ${loop.counterexample.trace[48].time} ms, state: `);
    expect(text).toContain("Violates the rule: flip 11 of 10 allowed in 1 minute");
    expect(text).not.toMatch(/^50\. /m);
    expect(text).toContain("The trace continues for 1156 more steps after the violation; the JSON report has all of them.");
  });

  it("JSON keeps every finding's annotation and passes its own schema check", () => {
    const { built, result } = report();
    expect(Object.keys(built.annotations).sort()).toEqual(result.findings.map((f) => f.id).sort());
    const json = reportJson(built);
    expect(json.ok).toBe(true);
    if (json.ok) expect(isReport(JSON.parse(json.text))).toBe(true);
  });

  it("a finding whose annotation failed is left out of `annotations` and keeps the raw steps", () => {
    const { result } = report();
    const built = buildReport(result, false, Object.fromEntries(result.findings.map((f) => [f.id, { ok: false as const, reason: "x" }])));
    expect(built.annotations).toEqual({});
    expect(reportMarkdown(built)).toContain("Causal steps, up to the first violation:");
  });
});
