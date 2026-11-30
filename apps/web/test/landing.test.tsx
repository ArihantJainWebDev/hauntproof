import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Landing } from "../src/features/landing/Landing";
import type { SampleFixture } from "../src/samples";
import { TEST_SAMPLES } from "./helpers/render";

const QUIET: SampleFixture = { ...TEST_SAMPLES[0], id: "quiet-house", name: "Quiet House" };
const renderLanding = (samples: SampleFixture[]) => render(<Landing samples={samples} setTheme={() => {}} theme="seance" />);

describe("landing actions (Req 1.2–1.5)", () => {
  it("with the Hollow House fixture, the action links to the workspace with it loaded", () => {
    renderLanding(TEST_SAMPLES);
    const link = screen.getByRole("link", { name: "Investigate the Hollow House" });
    expect(link.getAttribute("href")).toBe("#/investigate?sample=hollow-house");
    expect(screen.queryByText("The Hollow House sample is not in this build yet.")).toBeNull();
    expect(screen.getByRole("link", { name: "Bring your own automations" }).getAttribute("href")).toBe("#/investigate");
  });

  it("without it, the action is disabled with the stated text, even when another sample exists", () => {
    renderLanding([QUIET]);
    const button = screen.getByRole("button", { name: "Investigate the Hollow House" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("The Hollow House sample is not in this build yet.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Investigate the Quiet House/ })).toBeNull();
  });

  it("states the local-only promise and omits the HA agreement claim (Req 1.6, 1.7)", () => {
    renderLanding([]);
    expect(document.body.textContent).toContain("Runs entirely in your browser.");
    expect(document.body.textContent).not.toMatch(/Agrees with real Home Assistant/);
  });

  it("labels the hero lux-loop diagram as an explanation, not a live result (Req 1.9)", () => {
    renderLanding(TEST_SAMPLES);
    expect(screen.getByText("An explanation built from the sample's automations, not a live result.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/live replay|recorded replay/i);
  });
});
