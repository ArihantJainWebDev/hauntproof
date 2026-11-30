import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Finding, FixResult, InvestigationResult, IR } from "@hauntproof/engine";
import { PATCHED_YAML_FILENAME } from "../src/features/export/exportReport";
import { applyUnifiedDiff } from "../src/features/fixes/applyDiff";
import { FixPanel, outcomeFinding } from "../src/features/fixes/FixPanel";
import { ReplayDrawer } from "../src/features/replay/ReplayDrawer";
import { mockAssumptions, mockBound, mockLayout, mockLuxLoopFinding, mockSlowLuxLoop } from "../src/services/mock/fixtures";
import { DEFAULT_BUDGET } from "../src/state/investigationReducer";
import type { FixService } from "../src/services/types";
import { assertProperty, fc } from "./helpers/fc";
import { controllableInvestigation, HOLLOW_YAML, renderWorkspace, testServices } from "./helpers/render";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Unified diff replacing lines [start, start + removed.length) with `added`, with up to `context` lines around. */
function makeDiff(lines: string[], start: number, removedCount: number, added: string[], context: number): string {
  const before = Math.max(0, start - context);
  const after = Math.min(lines.length, start + removedCount + context);
  const body = [
    ...lines.slice(before, start).map((l) => ` ${l}`),
    ...lines.slice(start, start + removedCount).map((l) => `-${l}`),
    ...added.map((l) => `+${l}`),
    ...lines.slice(start + removedCount, after).map((l) => ` ${l}`),
  ];
  const oldCount = after - before;
  const newCount = oldCount - removedCount + added.length;
  return ["--- automations.yaml", "+++ automations.yaml", `@@ -${before + 1},${oldCount} +${before + 1},${newCount} @@`, ...body].join("\n");
}

const lineArb = fc.stringMatching(/^[ a-z0-9:_."-]{0,20}$/);

describe("applyUnifiedDiff", () => {
  it("applying a generated diff gives exactly the edited text", () => {
    assertProperty(fc.property(
      fc.array(lineArb, { minLength: 1, maxLength: 30 }),
      fc.nat(),
      fc.nat(4),
      fc.array(lineArb, { maxLength: 4 }),
      fc.nat(3),
      (lines, rawStart, rawRemoved, added, context) => {
        const start = rawStart % lines.length;
        const removed = Math.min(rawRemoved, lines.length - start);
        if (removed === 0 && added.length === 0) return;
        const expected = [...lines.slice(0, start), ...added, ...lines.slice(start + removed)].join("\n");
        expect(applyUnifiedDiff(lines.join("\n"), makeDiff(lines, start, removed, added, context))).toEqual({ ok: true, text: expected });
      },
    ));
  });

  it("refuses, without changing anything, when a context or removed line no longer matches", () => {
    const lines = ["a: 1", "b: 2", "c: 3", "d: 4"];
    const diff = makeDiff(lines, 2, 1, ["c: 30"], 1);
    expect(applyUnifiedDiff(lines.join("\n"), diff)).toEqual({ ok: true, text: "a: 1\nb: 2\nc: 30\nd: 4" });
    const edited = ["a: 1", "b: 20", "c: 3", "d: 4"].join("\n");
    const result = applyUnifiedDiff(edited, diff);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/^Line 2 of automations.yaml no longer matches the fix/);
  });

  it("rejects a diff with no hunk or unreadable lines", () => {
    expect(applyUnifiedDiff("a", "")).toEqual({ ok: false, reason: "The fix diff has no changes." });
    expect(applyUnifiedDiff("a", "garbage")).toMatchObject({ ok: false });
    expect(applyUnifiedDiff("a", "@@ -1 +1 @@\n?a")).toMatchObject({ ok: false });
  });
});

// HOLLOW_YAML line 5 is `      to: "on"`.
const YAML_LINES = HOLLOW_YAML.split("\n");
const PATCH_DIFF = makeDiff(YAML_LINES, 4, 1, ["      to: \"on\"", "      for: \"00:00:05\""], 1);
const PATCHED = applyUnifiedDiff(HOLLOW_YAML, PATCH_DIFF);

function fixResult(finding: Finding, ir: IR, overrides: Partial<FixResult> = {}): FixResult {
  return {
    findingId: finding.id,
    template: "restart_mode",
    patchedIr: ir,
    diff: PATCH_DIFF,
    rationale: "Restart cancels the stale run.",
    assumes: ["One motion sensor."],
    replayedOriginal: { kind: "no_violation_in_bound" },
    outcome: { kind: "no_violation_in_bound" },
    bound: mockBound(DEFAULT_BUDGET),
    assumptions: mockAssumptions,
    ...overrides,
  };
}

const fixService = (make: (finding: Finding, ir: IR) => FixResult[]): FixService => ({
  available: true,
  isMock: false,
  propose: (finding, ir) => Promise.resolve(make(finding, ir)),
});

describe("FixPanel use controls", () => {
  const finding = mockLuxLoopFinding(42);
  const ir: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };

  it("Apply passes the patched text; Download saves it under the fixed filename", async () => {
    const onApply = vi.fn();
    const downloads: string[] = [];
    const blobs: Blob[] = [];
    Object.assign(URL, { createObjectURL: vi.fn((blob: Blob) => { blobs.push(blob); return "blob:local"; }), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    render(<FixPanel budget={DEFAULT_BUDGET} finding={finding} ir={ir} onApply={onApply} service={fixService((f, i) => [fixResult(f, i)])} spec="" yaml={HOLLOW_YAML} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Apply to automations.yaml" }));
    expect(PATCHED.ok).toBe(true);
    expect(onApply).toHaveBeenCalledWith(PATCHED.ok ? PATCHED.text : "", expect.objectContaining({ template: "restart_mode" }));
    fireEvent.click(screen.getByRole("button", { name: "Download patched YAML" }));
    expect(downloads).toEqual([PATCHED_YAML_FILENAME]);
    expect(await blobs[0].text()).toBe(PATCHED.ok ? PATCHED.text : "");
  });

  it("a diff that does not match the current text shows why and offers no Apply or Download", async () => {
    render(<FixPanel budget={DEFAULT_BUDGET} finding={finding} ir={ir} onApply={vi.fn()} service={fixService((f, i) => [fixResult(f, i)])} spec="" yaml={"- id: something-else\n"} />);
    await act(async () => {});
    expect(screen.getByRole("status").textContent).toMatch(/This fix cannot be applied to the current text\. Line \d+ of automations.yaml no longer matches/);
    expect(screen.queryByRole("button", { name: "Apply to automations.yaml" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download patched YAML" })).toBeNull();
  });

  it("a persisting ghost says applying does not remove it, and its counterexample can be replayed", async () => {
    const onReplay = vi.fn();
    const slow = mockSlowLuxLoop(43);
    render(<FixPanel budget={DEFAULT_BUDGET} finding={finding} ir={ir} onApply={vi.fn()} onReplay={onReplay} service={fixService((f, i) => [fixResult(f, i, { template: "for_stabilisation", outcome: { kind: "ghost_persists", counterexample: slow } })])} spec="" yaml={HOLLOW_YAML} />);
    await act(async () => {});
    const card = screen.getByTestId("fix-card");
    expect(within(card).getByTestId("fix-verdict").textContent).toContain("Ghost persists");
    expect(within(card).getByText("Applying it does not remove this ghost: ghost persists.")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Replay this counterexample" }));
    expect(onReplay.mock.calls[0][0].counterexample).toBe(slow);
    expect(onReplay.mock.calls[0][0].title).toBe(`${finding.title} (after for: stabilisation)`);
  });

  it("outcomeFinding: none for no violation, the new finding for a new ghost", () => {
    const fix = fixResult(finding, ir);
    expect(outcomeFinding(finding, fix, { kind: "no_violation_in_bound" }, "fresh")).toBeNull();
    const other = { ...finding, id: "other" };
    expect(outcomeFinding(finding, fix, { kind: "new_ghost_introduced", finding: other }, "fresh")).toBe(other);
  });
});

describe("replay drawer: evidence from the fix check", () => {
  it("replays the returned counterexample, then goes back to the original", async () => {
    const finding = mockLuxLoopFinding(42);
    const ir: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
    const slow = mockSlowLuxLoop(43);
    const service = fixService((f, i) => [fixResult(f, i, { template: "for_stabilisation", replayedOriginal: { kind: "ghost_persists", counterexample: slow } })]);
    render(<ReplayDrawer caseLabel="Ghost 01" finding={finding} fix={{ service, ir, spec: "", budget: DEFAULT_BUDGET, yaml: HOLLOW_YAML }} initialTab="fix" isMock={false} layout={mockLayout} onClose={() => {}} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Replay this counterexample" }));
    expect(screen.getByRole("tab", { name: "Replay" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByTestId("causal-row")).toHaveLength(slow.trace.length);
    expect(screen.getByText(/Replaying evidence from the fix check/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the original ghost" }));
    expect(screen.getAllByTestId("causal-row")).toHaveLength(finding.counterexample.trace.length);
  });
});

describe("workspace: exorcise and undo", () => {
  const result = (findings: Finding[]): InvestigationResult => ({
    findings,
    bound: { sequences: 300, maxCommands: 20, seeds: [42], timedOut: false },
    budget: DEFAULT_BUDGET,
    assumptions: mockAssumptions,
    layout: mockLayout,
    coverage: { supported: 1, total: 1, unsupported: [] },
    engineVersion: "test-engine",
  });

  it("Apply replaces the editor text and closes the drawer; Undo restores it", async () => {
    const { service, runs } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service, fix: fixService((f, i) => [fixResult(f, i)]) }), sample: "hollow-house" });
    const editor = screen.getByLabelText("automations.yaml") as HTMLTextAreaElement;
    expect(editor.value).toBe(HOLLOW_YAML);
    fireEvent.click(screen.getByRole("button", { name: "Hold a séance" }));
    act(() => runs[0].emit({ kind: "done", result: result([mockLuxLoopFinding(42)]) }));
    fireEvent.click(within(screen.getByTestId("finding-card")).getByRole("button", { name: "Fix" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Apply to automations.yaml" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(editor.value).toBe(PATCHED.ok ? PATCHED.text : "");
    const notice = screen.getByText(/^Applied the Restart mode fix to automations.yaml\./);
    expect(notice.textContent).toContain("hold a new séance to check it");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(editor.value).toBe(HOLLOW_YAML);
    expect(screen.queryByText(/^Applied the Restart mode fix/)).toBeNull();
  });
});
