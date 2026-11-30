import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Finding, GhostClass, InvestigationResult } from "@hauntproof/engine";
import { parseAutomations } from "@hauntproof/engine";
import App from "../src/App";
import { FindingsList } from "../src/features/investigation/FindingsList";
import { REDACTED, WITHHELD, diagnosticsBlob, redact } from "../src/features/investigation/diagnosticsBlob";
import { NO_WORKER, workerInvestigation } from "../src/services/select";
import { yamlErrorReason } from "../src/features/workspace/Workspace";
import { mockAssumptions, mockLuxLoopFinding } from "../src/services/mock/fixtures";
import { DEFAULT_BUDGET, IDLE, investigationReducer } from "../src/state/investigationReducer";
import { assertProperty, fc } from "./helpers/fc";
import { HOLLOW_YAML, controllableInvestigation, renderWorkspace, testServices } from "./helpers/render";

afterEach(() => {
  vi.useRealTimers();
});

const result = (findings: Finding[]): InvestigationResult => ({
  findings,
  bound: { sequences: 300, maxCommands: 20, seeds: [42], timedOut: false },
  budget: DEFAULT_BUDGET,
  assumptions: mockAssumptions,
  layout: { areas: [] },
  coverage: { supported: 1, total: 1, unsupported: [] },
  engineVersion: "test-engine",
});

const hold = () => screen.getByRole("button", { name: /hold a séance/i });

describe("investigationReducer", () => {
  it("drops events from a cancelled or older run", () => {
    const running = investigationReducer(IDLE, { type: "start", runId: 2 });
    const stale = investigationReducer(running, { type: "event", runId: 1, event: { kind: "progress", sequences: 9, elapsedMs: 9 } });
    expect(stale).toBe(running);
    const cancelled = investigationReducer(running, { type: "cancel" });
    expect(investigationReducer(cancelled, { type: "event", runId: 2, event: { kind: "done", result: result([]) } })).toEqual(IDLE);
  });

  it("moves through running, progress and each terminal state", () => {
    const running = investigationReducer(IDLE, { type: "start", runId: 1 });
    expect(investigationReducer(running, { type: "event", runId: 1, event: { kind: "progress", sequences: 5, elapsedMs: 40 } })).toEqual({ status: "running", runId: 1, sequences: 5, elapsedMs: 40 });
    expect(investigationReducer(running, { type: "event", runId: 1, event: { kind: "failed", message: "x" } }).status).toBe("failed");
    expect(investigationReducer(running, { type: "event", runId: 1, event: { kind: "timeout", bound: result([]).bound, assumptions: mockAssumptions } }).status).toBe("timeout");
  });
});

describe("RunControls states", () => {
  it("production investigation without the Worker API: disabled with the stated reason", () => {
    renderWorkspace({ services: testServices({ investigation: workerInvestigation }), sample: "hollow-house" });
    expect(hold()).toHaveProperty("disabled", true);
    expect(screen.getByText(NO_WORKER)).toBeTruthy();
    expect(screen.getByText("Budget 300 · seed 42")).toBeTruthy();
  });

  it("empty YAML: disabled", () => {
    const { service } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }) });
    expect(hold()).toHaveProperty("disabled", true);
  });

  it("zero automations parsed: disabled with the reason", () => {
    vi.useFakeTimers();
    const { service } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }) });
    fireEvent.change(screen.getByLabelText("automations.yaml"), { target: { value: "just: text\n" } });
    act(() => vi.advanceTimersByTime(300));
    expect(hold()).toHaveProperty("disabled", true);
    expect(screen.getByText("No automations parsed.")).toBeTruthy();
  });

  it("YAML with parser errors: disabled with the error count, and nothing reaches the service", () => {
    vi.useFakeTimers();
    const { service, runs } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }) });
    const yaml = `${HOLLOW_YAML}\n- id: broken\n  triggers:\n    - platform: numeric_state\n      entity_id: sensor.x\n      above: banana\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.b\n`;
    fireEvent.change(screen.getByLabelText("automations.yaml"), { target: { value: yaml } });
    act(() => vi.advanceTimersByTime(300));
    expect(hold()).toHaveProperty("disabled", true);
    expect(screen.getByText(yamlErrorReason(1))).toBeTruthy();
    fireEvent.click(hold());
    expect(runs).toHaveLength(0);
  });

  it("running shows live counters and Cancel returns to idle within 500 ms", () => {
    vi.useFakeTimers();
    const { service, runs } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }), sample: "hollow-house" });
    fireEvent.click(hold());
    expect(runs).toHaveLength(1);
    expect(runs[0].spec).toContain("WHILE");
    act(() => runs[0].emit({ kind: "progress", sequences: 120, elapsedMs: 142 }));
    expect(screen.getByText("120")).toBeTruthy();
    expect(screen.getByText("142 ms")).toBeTruthy();
    const started = Date.now();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(runs[0].cancel).toHaveBeenCalledTimes(1);
    expect(hold()).toBeTruthy();
    expect(Date.now() - started).toBeLessThan(500);
    // A late event from the cancelled run is ignored by the reducer.
    act(() => runs[0].emitRaw({ kind: "done", result: result([mockLuxLoopFinding(42)]) }));
    expect(screen.queryAllByTestId("finding-card")).toHaveLength(0);
  });

  it("has no progress bar, percentage or spinner while running", () => {
    const { service, runs } = controllableInvestigation();
    const { container } = renderWorkspace({ services: testServices({ investigation: service }), sample: "hollow-house" });
    fireEvent.click(hold());
    act(() => runs[0].emit({ kind: "progress", sequences: 30, elapsedMs: 10 }));
    expect(container.querySelector("progress, [role='progressbar']")).toBeNull();
    expect(screen.getByRole("region", { name: "Investigation" }).textContent).not.toMatch(/\d+\s*%/);
  });

  it("timeout shows the bound and raises the budget for the next run", () => {
    const { service, runs } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }), sample: "hollow-house" });
    fireEvent.click(hold());
    act(() => runs[0].emit({ kind: "timeout", bound: { sequences: 137, maxCommands: 20, seeds: [42], timedOut: true }, assumptions: mockAssumptions }));
    expect(screen.getByText("Time limit reached")).toBeTruthy();
    expect(screen.getByText("137")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /raise budget/i }));
    expect(runs).toHaveLength(2);
    expect(runs[1].budget).toEqual({ ...DEFAULT_BUDGET, numRuns: 600, timeoutMs: 16000 });
  });

  it("failure shows the heading, Retry and user-data-free diagnostics", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { service, runs } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }), sample: "hollow-house" });
    fireEvent.click(hold());
    act(() => runs[0].emit({ kind: "failed", message: "worker crashed near light.living_room" }));
    expect(screen.getByRole("heading", { name: "The séance was interrupted" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /copy diagnostics/i })));
    const copied = String((writeText.mock.calls as unknown[][])[0][0]);
    expect(copied).toContain("engine: test-engine");
    expect(copied).toContain("budget: numRuns=300");
    expect(copied).toContain("build: test");
    expect(copied).not.toContain("light.living_room");
    expect(copied).not.toContain("dark-motion-light");
    expect(screen.getByText("Diagnostics copied.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(runs).toHaveLength(2);
  });

  it("zero findings uses the bound and opens the assumptions", () => {
    const { service, runs } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }), sample: "hollow-house" });
    fireEvent.click(hold());
    act(() => runs[0].emit({ kind: "done", result: result([]) }));
    expect(screen.getByText(/No ghosts found in 300 sequences of ≤20 events\. That's a bound, not a blessing\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See assumptions" }));
    const dialog = screen.getByRole("dialog", { name: "Assumptions" });
    expect(within(dialog).getByText(/A-ORD: cascades processed first-in, first-out/)).toBeTruthy();
    expect(within(dialog).getByText("2,000 ms")).toBeTruthy();
  });

  it("announces findings once through a polite live region", () => {
    const { service, runs } = controllableInvestigation();
    renderWorkspace({ services: testServices({ investigation: service }), sample: "hollow-house" });
    fireEvent.click(hold());
    act(() => runs[0].emit({ kind: "progress", sequences: 10, elapsedMs: 10 }));
    const live = document.querySelector("[aria-live='polite'].sr-only");
    expect(live?.textContent).toBe("");
    act(() => runs[0].emit({ kind: "done", result: result([mockLuxLoopFinding(42)]) }));
    expect(live?.textContent).toBe("1 ghost found. Ghost 01, Poltergeist: Living room light feeds its own lux sensor.");
  });
});

const ID_CHARS = "αβγδεζηθικλμνξοπρστυφχψω".split("");
const idArb = fc.array(fc.constantFrom(...ID_CHARS), { minLength: 1, maxLength: 8 }).map((chars) => chars.join(""));
const CLASSES: GhostClass[] = ["poltergeist", "phantom", "runaway", "unmet_response"];
const LABEL: Record<GhostClass, string> = { poltergeist: "Poltergeist", phantom: "Phantom", runaway: "Runaway", unmet_response: "Unmet response" };

describe("Property 3", () => {
  // Feature: ui-shell, Property 3: Findings list renders one ordered case per finding
  it("renders one ordered case per finding with class, title and automation IDs", () => {
    const findingArb = fc.record({
      ghostClass: fc.constantFrom(...CLASSES),
      title: idArb,
      ids: fc.uniqueArray(idArb, { minLength: 1, maxLength: 3 }),
    });
    assertProperty(fc.property(fc.array(findingArb, { maxLength: 30 }), (specs) => {
      const findings = specs.map((s, i) => ({ ...mockLuxLoopFinding(42), id: `f${i}`, ghostClass: s.ghostClass, title: `${s.title}-${i}`, involvedAutomationIds: s.ids }));
      const { unmount } = render(<FindingsList fixUnavailable="x" isMock={false} onFix={() => {}} onReplay={() => {}} onSeeAssumptions={() => {}} result={result(findings)} />);
      const cards = screen.queryAllByTestId("finding-card");
      expect(cards).toHaveLength(findings.length);
      cards.forEach((card, i) => {
        expect(within(card).getByTestId("case-number").textContent).toBe(`Ghost ${String(i + 1).padStart(2, "0")}`);
        expect(within(card).getByTestId("ghost-class").textContent).toBe(LABEL[findings[i].ghostClass]);
        expect(within(card).getByRole("heading").textContent).toBe(findings[i].title);
        for (const id of findings[i].involvedAutomationIds) expect(within(card).getByText(id)).toBeTruthy();
      });
      unmount();
    }));
  });
});

describe("Property 6", () => {
  // Feature: ui-shell, Property 6: Diagnostics blob contains no user data
  it("contains version, budget and mode and no workspace data", () => {
    assertProperty(fc.property(
      fc.uniqueArray(idArb, { minLength: 1, maxLength: 4 }),
      fc.uniqueArray(idArb, { minLength: 1, maxLength: 4 }),
      idArb,
      fc.array(fc.oneof(fc.string({ maxLength: 6 }), fc.constant("ID")), { maxLength: 8 }),
      (automationIds, entityNames, specWord, messageParts) => {
        const allEntities = entityNames.map((name) => `light.${name}`);
        const yaml = automationIds.map((id, i) => `- id: ${id}\n  triggers:\n    - platform: state\n      entity_id: ${allEntities[i % allEntities.length]}\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: ${allEntities[(i + 1) % allEntities.length]}\n`).join("");
        const entities = [...new Set(automationIds.flatMap((_, i) => [allEntities[i % allEntities.length], allEntities[(i + 1) % allEntities.length]]))];
        const specEntity = `switch.${specWord}`;
        const spec = `WHILE ${entities[0]} IS on, ${specEntity} SHALL be on.`;
        const ir = parseAutomations(yaml);
        const pool = [...automationIds, ...entities, spec, specEntity, ...yaml.split("\n").filter((l) => l.trim())];
        const message = messageParts.map((part, i) => (part === "ID" ? pool[i % pool.length] : part)).join(" ");
        const blob = diagnosticsBlob({ engineVersion: "engine-1", budget: DEFAULT_BUDGET, message, buildMode: "test", ir, yaml, spec });
        expect(blob).toContain("engine: engine-1");
        expect(blob).toContain("numRuns=300 maxCommands=20 timeoutMs=8000 seed=42");
        expect(blob).toContain("build: test");
        for (const token of [...automationIds, ...entities, specEntity]) expect(blob).not.toContain(token);
        for (const line of yaml.split("\n").map((l) => l.trim()).filter(Boolean)) expect(blob).not.toContain(line);
        expect(blob).not.toContain(spec);
      },
    ));
  });

  it("withholds a message that redaction cannot clean", () => {
    expect(redact("a light.x b", ["light.x"])).toBe(`a ${REDACTED} b`);
    expect(redact("red", ["red", "redact"])).toBe(WITHHELD);
  });
});

describe("Workspace with the parsed sample", () => {
  it("parses the sample on load", () => {
    renderWorkspace({ sample: "hollow-house" });
    expect(screen.getByLabelText("automations.yaml")).toHaveProperty("value", HOLLOW_YAML);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Hollow House");
  });
});

describe("Forbidden_Word scan", () => {
  const FORBIDDEN = /\b(safe|guaranteed)\b|AI-powered/i;

  it("no screen state shows safe, guaranteed or AI-powered", () => {
    const seen: string[] = [];
    const landing = render(<App />);
    seen.push(document.body.textContent ?? "");
    landing.unmount();
    const events = [
      { kind: "progress", sequences: 5, elapsedMs: 5 },
      { kind: "done", result: result([mockLuxLoopFinding(42)]) },
      { kind: "done", result: result([]) },
      { kind: "timeout", bound: result([]).bound, assumptions: mockAssumptions },
      { kind: "failed", message: "boom" },
    ] as const;
    for (const event of [null, ...events]) {
      const { service, runs } = controllableInvestigation();
      const view = renderWorkspace({ services: testServices({ investigation: service }), sample: event ? "hollow-house" : null });
      if (event) {
        fireEvent.click(hold());
        act(() => runs[0].emit(event));
      }
      seen.push(document.body.textContent ?? "");
      fireEvent.click(screen.getByRole("button", { name: "Open assumptions" }));
      seen.push(document.body.textContent ?? "");
      view.unmount();
    }
    for (const text of seen) expect(text.match(FORBIDDEN)?.[0]).toBeUndefined();
  });
});
