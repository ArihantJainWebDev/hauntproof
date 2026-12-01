import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FixReport, IR } from "@hauntproof/engine";
import { FIX_CANCELLED, FIX_NO_SEANCE, FixPanel } from "../src/features/fixes/FixPanel";
import { parseUnifiedDiff } from "../src/features/fixes/diff";
import { TEMPLATE_NAME, freshOutcomeText, replayOutcomeText } from "../src/features/fixes/fixCopy";
import { FIX_STOPPED, fixReducer, type FixCheckState } from "../src/features/fixes/fixState";
import { mockFixEvents } from "../src/services/mock/fixMock";
import { mockAssumptions, mockLayout, mockLuxLoopFinding, mockPhantomFinding, mockSlowLuxLoop } from "../src/services/mock/fixtures";
import type { FixEvent, FixRequest } from "../src/services/types";
import { controllableFix } from "./helpers/fix";
const IR_EMPTY: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const lux = mockLuxLoopFinding(42);
const request = (finding = lux): FixRequest => ({ finding, findings: [finding], ir: IR_EMPTY, yaml: "", spec: "", layout: mockLayout, budget: BUDGET, assumptions: mockAssumptions });
const events = mockFixEvents(request());
const proposals = events[0] as Extract<FixEvent, { kind: "proposals" }>;
const reportFor = (name: FixReport["templateName"]) => (events.find((e) => e.kind === "report" && e.templateName === name) as Extract<FixEvent, { kind: "report" }>).report;
const FORBIDDEN = /\b(safe|guaranteed|proved|fixed)\b/i;
describe("fix outcome copy", () => {
  it("for: stabilisation on the lux loop is never reported as fixed", () => {
    const report = reportFor("for_stabilisation");
    expect(report.fixResult.outcome.kind).toBe("ghost_persists");
    expect(replayOutcomeText(report.fixResult.replayedOriginal)).toMatch(/^Ghost persists\./);
    expect(freshOutcomeText(report.freshOutcome, report.fixResult.bound, report.reverifySeeds)).not.toMatch(FORBIDDEN);
  });
  it("no violation in bound names sequences, events, the re-verify seeds and assumptions", () => {
    const report = reportFor("hysteresis");
    expect(freshOutcomeText(report.freshOutcome, report.fixResult.bound, report.reverifySeeds)).toBe("No violation in 1,200 sequences of ≤20 events (seeds 42, 43, 44, 45), under the stated assumptions.");
    expect(replayOutcomeText(report.fixResult.replayedOriginal)).toBe("No violation when the stored counterexample is replayed on the patch.");
  });
  it("a new ghost names its class and title", () => {
    const report = reportFor("hysteresis");
    expect(freshOutcomeText({ kind: "new_ghost_introduced", finding: mockPhantomFinding(42) }, report.fixResult.bound, report.reverifySeeds)).toBe("New ghost introduced: Phantom, “Living room goes dark while someone is still there”.");
  });
  it("names motion_clear_off by its templateName", () => {
    expect(TEMPLATE_NAME.motion_clear_off).toBe("Turn off when motion clears");
  });
  it("parses diff line numbers", () => {
    const rows = parseUnifiedDiff(reportFor("hysteresis").fixResult.diff).filter((r) => r.kind !== "file" && r.kind !== "hunk");
    expect(rows.map((r) => [r.kind, r.oldLine, r.newLine, r.text.trim()])).toEqual([
      ["context", 26, 26, "- trigger: numeric_state"],
      ["context", 27, 27, "entity_id: sensor.living_room_lux"],
      ["remove", 28, null, "above: 300"],
      ["add", null, 28, "above: 1000"],
    ]);
  });
});
describe("fixReducer: one typed state per template and request", () => {
  const started = fixReducer({ status: "idle" }, { type: "start", requestId: 1 });
  const feed = (state: FixCheckState, list: FixEvent[], requestId = 1) => list.reduce((s, event) => fixReducer(s, { type: "event", requestId, event }), state);
  const statuses = (state: FixCheckState) => ("templates" in state ? state.templates.map((t) => `${t.templateName}:${t.status}`) : []);
  it("proposals: not applicable entries keep their reason, the first applicable starts verifying", () => {
    const state = feed(started, [proposals]);
    expect(state.status).toBe("checking");
    expect(statuses(state)).toEqual(["restart_mode:not_applicable", "hysteresis:verifying", "for_stabilisation:queued", "motion_clear_off:not_applicable"]);
  });
  it("a report moves the next queued template to verifying; done ends the check", () => {
    const state = feed(started, events);
    expect(state.status).toBe("done");
    expect(statuses(state)).toEqual(["restart_mode:not_applicable", "hysteresis:verified", "for_stabilisation:verified", "motion_clear_off:not_applicable"]);
  });
  it("progress is stored on the template it names", () => {
    const state = feed(started, events.slice(0, 2));
    const hysteresis = "templates" in state ? state.templates.find((t) => t.templateName === "hysteresis") : undefined;
    expect(hysteresis).toMatchObject({ status: "verifying", progress: { sequences: 600, seedIndex: 1, totalRuns: 1200 } });
  });
  it("a template failure is local; the next template still runs", () => {
    const state = feed(started, [proposals, { kind: "template-failed", templateName: "hysteresis", message: "boom" }]);
    expect(statuses(state)).toEqual(["restart_mode:not_applicable", "hysteresis:failed", "for_stabilisation:verifying", "motion_clear_off:not_applicable"]);
  });
  it("events for an older request change nothing", () => {
    const newer = fixReducer(feed(started, [proposals]), { type: "start", requestId: 2 });
    expect(feed(newer, events, 1)).toBe(newer);
  });
  it("a failure keeps finished reports and marks unfinished templates as stopped", () => {
    const state = feed(started, [...events.slice(0, 3), { kind: "failed", message: "worker gone" }]);
    expect(state).toMatchObject({ status: "failed", message: "worker gone" });
    expect(statuses(state)).toEqual(["restart_mode:not_applicable", "hysteresis:verified", "for_stabilisation:failed", "motion_clear_off:not_applicable"]);
    const forStab = "templates" in state ? state.templates.find((t) => t.templateName === "for_stabilisation") : undefined;
    expect(forStab).toMatchObject({ message: FIX_STOPPED });
  });
});
describe("FixPanel", () => {
  it("shows proposing, then progress, then each verified template with diff, rationale, assumptions and both outcomes", async () => {
    const { service, starts } = controllableFix();
    render(<FixPanel request={request()} service={service} yaml="" />);
    expect(screen.getByText("Checking which fix templates apply to this ghost…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    act(() => starts[0].emit(events[0]));
    act(() => starts[0].emit(events[1]));
    expect(screen.getByTestId("fix-progress").textContent).toContain("600 of 1,200 sequences, seed 2 of 4");
    expect(screen.getByRole("article", { name: "for: stabilisation: Waiting to re-verify" })).toBeTruthy();
    // Nothing can be applied before its re-verification has a result.
    expect(screen.queryByRole("button", { name: "Apply to automations.yaml" })).toBeNull();
    act(() => events.slice(2).forEach((e) => starts[0].emit(e)));
    const cards = screen.getAllByTestId("fix-card");
    expect(cards.map((c) => within(c).getByTestId("fix-verdict").textContent?.trim())).toEqual(["No violation in bound", "Ghost persists"]);
    expect(screen.getByText("4 templates checked, 2 apply to this ghost.")).toBeTruthy();
    const forCard = screen.getByRole("article", { name: "for: stabilisation: Ghost persists" });
    expect(within(forCard).getByText("Why this might work")).toBeTruthy();
    expect(within(forCard).getByText("What it assumes")).toBeTruthy();
    expect(within(forCard).getByRole("table", { name: "YAML diff" }).textContent).toContain("for: \"00:00:30\"");
    expect(within(forCard).getByTestId("fix-verdict-text").textContent).toBe(reportFor("for_stabilisation").verdictText);
    expect(within(forCard).getByText(/Stored counterexample, replayed on the patch/)).toBeTruthy();
    expect(within(forCard).getByText(/Fresh search with the same budget/)).toBeTruthy();
    expect(forCard.textContent).not.toMatch(FORBIDDEN);
    const skipped = screen.getByRole("region", { name: "Templates that do not apply" });
    expect(within(skipped).getAllByRole("listitem").map((li) => li.textContent?.split(":")[0])).toEqual(["Restart mode", "Turn off when motion clears"]);
  });
  it("shows the engine's templateName, never the frozen template id", () => {
    const { service, starts } = controllableFix();
    render(<FixPanel request={request()} service={service} yaml="" />);
    const motion = { ...reportFor("hysteresis"), templateName: "motion_clear_off" as const, fixResult: { ...reportFor("hysteresis").fixResult, template: "for_stabilisation" as const } };
    const entry = { ...(proposals.entries[1] as Extract<(typeof proposals.entries)[number], { applicable: true }>), templateName: "motion_clear_off" as const, template: "for_stabilisation" as const };
    act(() => {
      starts[0].emit({ kind: "proposals", entries: [entry] });
      starts[0].emit({ kind: "report", templateName: "motion_clear_off", report: motion });
      starts[0].emit({ kind: "done" });
    });
    expect(screen.getByRole("article", { name: "Turn off when motion clears: No violation in bound" })).toBeTruthy();
    expect(screen.queryByText("for: stabilisation")).toBeNull();
  });
  it("lists pre-existing and new ghosts from the report", () => {
    const { service, starts } = controllableFix();
    render(<FixPanel onReplay={() => {}} request={request()} service={service} yaml="" />);
    const phantom = mockPhantomFinding(42);
    const withGhosts: FixReport = { ...reportFor("hysteresis"), preExistingGhosts: [phantom], newGhosts: [{ ...phantom, id: "new-1", title: "A new phantom" }] };
    act(() => {
      starts[0].emit(proposals);
      starts[0].emit({ kind: "report", templateName: "hysteresis", report: withGhosts });
    });
    const card = screen.getByRole("article", { name: /^Hysteresis band:/ });
    expect(within(card).getByText("Other ghosts from the séance, still present")).toBeTruthy();
    expect(within(card).getByText(`Phantom: ${phantom.title}`)).toBeTruthy();
    expect(within(card).getByText("Phantom: A new phantom")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Replay the new ghost" })).toBeTruthy();
  });
  it("ignores a stale result from an earlier request and cancels it", () => {
    const { service, starts } = controllableFix();
    const { rerender } = render(<FixPanel request={request()} service={service} yaml="" />);
    const phantom = mockPhantomFinding(42);
    rerender(<FixPanel request={request(phantom)} service={service} yaml="" />);
    expect(starts[0].cancel).toHaveBeenCalled();
    act(() => events.forEach((e) => starts[0].emit(e)));
    expect(screen.queryAllByTestId("fix-card")).toHaveLength(0);
    act(() => mockFixEvents(request(phantom)).forEach((e) => starts[1].emit(e)));
    expect(screen.getByText("No fix template applies to this ghost.")).toBeTruthy();
  });
  it("a failed check shows plain recovery text and Re-run starts again", () => {
    const { service, starts } = controllableFix();
    render(<FixPanel request={request()} service={service} yaml="" />);
    act(() => starts[0].emit({ kind: "failed", message: "The engine worker stopped unexpectedly." }));
    expect(screen.getByRole("alert").textContent).toBe("The engine worker stopped unexpectedly. Re-run the checks to start again.");
    fireEvent.click(screen.getByRole("button", { name: /re-run checks/i }));
    expect(starts).toHaveLength(2);
  });
  it("Stop cancels the running check and says so", () => {
    const { service, starts } = controllableFix();
    render(<FixPanel request={request()} service={service} yaml="" />);
    act(() => starts[0].emit(proposals));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(starts[0].cancel).toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(`${FIX_CANCELLED} Re-run the checks to start again.`);
    expect(screen.getByRole("article", { name: "Hysteresis band: Check failed" })).toBeTruthy();
  });
  it("unmounting cancels the check", () => {
    const { service, starts } = controllableFix();
    const { unmount } = render(<FixPanel request={request()} service={service} yaml="" />);
    unmount();
    expect(starts[0].cancel).toHaveBeenCalled();
  });
  it("an unavailable service says so and shows no controls", () => {
    const start = vi.fn();
    render(<FixPanel request={request()} service={{ available: false, unavailableReason: "Fixes are not available in this build.", isMock: false, start }} yaml="" />);
    expect(screen.getByText("Fixes are not available in this build.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });
  it("without a séance it asks for one and starts nothing", () => {
    const { service, starts } = controllableFix();
    render(<FixPanel request={null} service={service} yaml="" />);
    expect(screen.getByText(FIX_NO_SEANCE)).toBeTruthy();
    expect(starts).toHaveLength(0);
  });
  it("a persisting ghost from the fresh search can be replayed separately from the stored one", () => {
    const { service, starts } = controllableFix();
    const onReplay = vi.fn();
    render(<FixPanel onReplay={onReplay} request={request()} service={service} yaml="" />);
    act(() => events.forEach((e) => starts[0].emit(e)));
    const card = screen.getByRole("article", { name: "for: stabilisation: Ghost persists" });
    fireEvent.click(within(card).getByRole("button", { name: "Replay the fresh counterexample" }));
    expect(onReplay.mock.calls[0][0].counterexample).toEqual(mockSlowLuxLoop(43));
  });
});
