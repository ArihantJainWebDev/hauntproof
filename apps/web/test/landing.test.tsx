import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { collectKnownEntities, DEFAULT_BUDGET, explore, parseAutomations, parseHouseSpec } from "@hauntproof/engine";
import { Landing, LANDING_FACTS } from "../src/features/landing/Landing";
import { parseLayout, sampleById } from "../src/samples";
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

describe("landing facts are engine output (claims policy: no number the repo cannot reproduce)", () => {
  const run = (id: string) => {
    const sample = sampleById(id);
    const layout = sample ? parseLayout(sample.layout) : null;
    if (!sample || !layout) throw new Error(`sample ${id} missing`);
    const ir = parseAutomations(sample.yaml);
    const result = explore({ ir, layout, monitors: parseHouseSpec(sample.spec, collectKnownEntities(ir, layout)).monitors, options: { budget: { seed: LANDING_FACTS.budget.seed } } });
    if (!result.ok) throw new Error("explore failed");
    return result.result;
  };

  it("the default budget matches the page", () => {
    expect({ sequences: DEFAULT_BUDGET.numRuns, maxCommands: DEFAULT_BUDGET.maxCommands, seed: DEFAULT_BUDGET.seed }).toEqual(LANDING_FACTS.budget);
  });

  it("Hollow House, seed 42: the shrunk lux loop and the hallway phantom have the stated command counts", () => {
    const { findings } = run("hollow-house");
    const loop = findings.find((f) => f.ghostClass === "poltergeist");
    const phantom = findings.find((f) => f.ghostClass === "phantom");
    expect(loop?.counterexample.commands).toHaveLength(LANDING_FACTS.luxLoopCommands);
    expect(loop?.counterexample.locallyMinimal).toBe(true);
    expect(phantom?.counterexample.commands).toHaveLength(LANDING_FACTS.phantomCommands);
  });

  it("Quiet House, seed 42: the stated number of ghosts in the stated number of sequences", () => {
    const result = run("quiet-house");
    expect(result.findings).toHaveLength(LANDING_FACTS.quietHouseGhosts);
    expect(result.bound.sequences).toBe(LANDING_FACTS.budget.sequences);
  });
});
