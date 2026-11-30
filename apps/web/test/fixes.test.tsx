import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Finding, FixResult, IR } from "@hauntproof/engine";
import { FixPanel } from "../src/features/fixes/FixPanel";
import { parseUnifiedDiff } from "../src/features/fixes/diff";
import { outcomeText, verdict } from "../src/features/fixes/fixCopy";
import { mockFixResults } from "../src/services/mock/fixMock";
import { mockLuxLoopFinding, mockPhantomFinding } from "../src/services/mock/fixtures";
import type { FixService } from "../src/services/types";

const IR_EMPTY: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };
const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const lux = mockLuxLoopFinding(42);
const fixes = mockFixResults(lux, IR_EMPTY, BUDGET);
const byTemplate = (template: FixResult["template"]) => fixes.find((f) => f.template === template)!;

function deferredService() {
  const pending: Array<{ finding: Finding; resolve: (fixes: FixResult[]) => void; reject: (e: unknown) => void }> = [];
  const service: FixService = {
    available: true,
    isMock: false,
    propose: (finding) => new Promise((resolve, reject) => pending.push({ finding, resolve, reject })),
  };
  return { service, pending };
}

const FORBIDDEN = /\b(safe|guaranteed|proved|fixed)\b/i;

describe("fix outcome copy", () => {
  it("for: stabilisation on the lux loop is never reported as fixed", () => {
    const fix = byTemplate("for_stabilisation");
    expect(verdict(fix)).toBe("ghost_persists");
    expect(outcomeText(fix.outcome, fix.bound)).toMatch(/^Ghost persists\./);
    expect(outcomeText(fix.outcome, fix.bound)).not.toMatch(FORBIDDEN);
  });

  it("no violation in bound names sequences, events, seeds and assumptions", () => {
    const fix = byTemplate("hysteresis");
    expect(outcomeText(fix.outcome, fix.bound)).toBe("No violation in 300 sequences of ≤20 events (seeds 42, 43, 44, 45), under the stated assumptions.");
  });

  it("a persisting ghost in either outcome makes the card verdict persist", () => {
    const fix = { ...byTemplate("hysteresis"), replayedOriginal: byTemplate("for_stabilisation").replayedOriginal };
    expect(verdict(fix)).toBe("ghost_persists");
    const fresh = { ...byTemplate("hysteresis"), outcome: { kind: "new_ghost_introduced" as const, finding: mockPhantomFinding(42) } };
    expect(verdict(fresh)).toBe("new_ghost_introduced");
    expect(outcomeText(fresh.outcome, fresh.bound)).toBe("New ghost introduced: Phantom, “Living room goes dark while someone is still there”.");
  });

  it("parses diff line numbers", () => {
    const rows = parseUnifiedDiff(byTemplate("hysteresis").diff).filter((r) => r.kind !== "file" && r.kind !== "hunk");
    expect(rows.map((r) => [r.kind, r.oldLine, r.newLine, r.text.trim()])).toEqual([
      ["context", 26, 26, "- trigger: numeric_state"],
      ["context", 27, 27, "entity_id: sensor.living_room_lux"],
      ["remove", 28, null, "above: 300"],
      ["add", null, 28, "above: 1000"],
    ]);
  });
});

describe("FixPanel", () => {
  it("shows pending, then each template with diff, rationale, assumptions and both outcomes", async () => {
    const { service, pending } = deferredService();
    render(<FixPanel yaml="" budget={BUDGET} finding={lux} ir={IR_EMPTY} service={service} spec="" />);
    expect(screen.getByText("Checking fix templates against this ghost…")).toBeTruthy();
    expect(screen.getByRole("button", { name: /re-run checks/i })).toHaveProperty("disabled", true);
    await act(async () => pending[0].resolve(fixes));
    const cards = screen.getAllByTestId("fix-card");
    expect(cards.map((c) => within(c).getByTestId("fix-verdict").textContent?.trim())).toEqual(["No violation in bound", "Ghost persists"]);
    const forCard = screen.getByRole("article", { name: "for: stabilisation: Ghost persists" });
    expect(within(forCard).getByText("Why this might work")).toBeTruthy();
    expect(within(forCard).getByText("What it assumes")).toBeTruthy();
    expect(within(forCard).getByRole("table", { name: "YAML diff" }).textContent).toContain("for: \"00:00:30\"");
    expect(within(forCard).getByText(/Stored counterexample, replayed on the patch/)).toBeTruthy();
    expect(within(forCard).getByText(/Fresh search with the same budget/)).toBeTruthy();
    expect(forCard.textContent).not.toMatch(FORBIDDEN);
  });

  it("ignores a stale result from an earlier request", async () => {
    const { service, pending } = deferredService();
    const { rerender } = render(<FixPanel yaml="" budget={BUDGET} finding={lux} ir={IR_EMPTY} service={service} spec="" />);
    const phantom = mockPhantomFinding(42);
    rerender(<FixPanel yaml="" budget={BUDGET} finding={phantom} ir={IR_EMPTY} service={service} spec="" />);
    await act(async () => pending[0].resolve(fixes));
    expect(screen.queryAllByTestId("fix-card")).toHaveLength(0);
    await act(async () => pending[1].resolve([]));
    expect(screen.getByText("No fix template applies to this ghost.")).toBeTruthy();
  });

  it("a failed request shows plain recovery text and Re-run asks again", async () => {
    const { service, pending } = deferredService();
    render(<FixPanel yaml="" budget={BUDGET} finding={lux} ir={IR_EMPTY} service={service} spec="" />);
    await act(async () => pending[0].reject(new Error("worker gone")));
    expect(screen.getByRole("alert").textContent).toBe("The fix check stopped before it finished. Re-run the checks.");
    fireEvent.click(screen.getByRole("button", { name: /re-run checks/i }));
    expect(pending).toHaveLength(2);
  });

  it("an unavailable service says so and shows no controls", () => {
    const propose = vi.fn();
    render(<FixPanel yaml="" budget={BUDGET} finding={lux} ir={IR_EMPTY} service={{ available: false, unavailableReason: "Fixes are not available in this build yet.", isMock: false, propose }} spec="" />);
    expect(screen.getByText("Fixes are not available in this build yet.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(propose).not.toHaveBeenCalled();
  });
});
