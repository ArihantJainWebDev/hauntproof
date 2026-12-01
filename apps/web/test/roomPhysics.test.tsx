import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RunControls } from "../src/features/investigation/RunControls";
import type { RunState } from "../src/state/investigationReducer";

const BUDGET = { numRuns: 300, maxCommands: 20, timeoutMs: 8000, seed: 42 };
const renderControls = (state: RunState, on: boolean, onChange = vi.fn()) => {
  render(
    <RunControls
      budget={BUDGET}
      diagnostics={null}
      disabledReason={null}
      environment={{ on, onChange }}
      idleHint=""
      nextBudget={BUDGET}
      onCancel={() => {}}
      onRaiseBudget={() => {}}
      onRetry={() => {}}
      onStart={() => {}}
      state={state}
    />,
  );
  return onChange;
};

describe("Room physics switch (the MWP-5b counterfactual, in the UI)", () => {
  it("is a labelled switch, on by default, that reports the new value", () => {
    const onChange = renderControls({ status: "idle" }, true);
    const toggle = screen.getByRole("switch", { name: "Room physics" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.getAttribute("aria-describedby")).toBeTruthy();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(false, expect.anything());
  });

  it("says what switching it off removes", () => {
    renderControls({ status: "idle" }, false);
    expect(screen.getByRole("switch", { name: "Room physics" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Off: lights no longer change lux. Ghosts that travel through the room cannot appear.")).toBeTruthy();
  });

  it("cannot change during a séance", () => {
    const onChange = renderControls({ status: "running", runId: 1, sequences: 3, elapsedMs: 10 }, true);
    const toggle = screen.getByRole("switch", { name: "Room physics" });
    expect(toggle.getAttribute("aria-disabled") === "true" || toggle.hasAttribute("data-disabled")).toBe(true);
    fireEvent.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });
});
