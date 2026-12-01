import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PARTS, PartsDiagram } from "../src/features/landing/PartsDiagram";

/**
 * Regression (reported from the deployed landing, 1 Dec): the parts diagram drew its labels as SVG
 * text. SVG text scales with the drawing, so on narrower windows it fell under the browser's minimum
 * font size, was enlarged, and ran past its boxes. The diagram is now HTML, so labels wrap.
 */
describe("bugfix: the parts diagram has no SVG text", () => {
  it("renders no <svg> <text>, only HTML labels", () => {
    const { container } = render(<PartsDiagram />);
    expect(container.querySelectorAll("svg text")).toHaveLength(0);
    for (const label of ["IR", "lights", "lux", "trace", "commands", "verdict", "shortest story"]) {
      expect(container.textContent).toContain(label);
    }
  });

  it("each part is a toggle button; selecting one explains it, selecting it again clears", () => {
    render(<PartsDiagram />);
    const simulator = screen.getAllByRole("button", { name: /^2 Simulator/ })[0];
    fireEvent.click(simulator);
    expect(simulator.getAttribute("aria-pressed")).toBe("true");
    expect(document.body.textContent).toContain(PARTS[1].without);
    fireEvent.click(simulator);
    expect(simulator.getAttribute("aria-pressed")).toBe("false");
    expect(document.body.textContent).toContain("Select a part to see what it does and what breaks without it.");
  });

  it("states every flow as text for screen readers", () => {
    render(<PartsDiagram />);
    expect(document.body.textContent).toContain("The explorer sends commands: motion, daylight, doors and time.");
    expect(document.body.textContent).toContain("The shortest failing story goes to the replay.");
  });
});
