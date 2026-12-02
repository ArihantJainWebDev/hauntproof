import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAutomations } from "@hauntproof/engine";
import type { Action, Condition, Coverage, Diagnostic, IR, SourceRange, Trigger } from "@hauntproof/engine";
import { CoverageChip, coverageAccessibleName, coverageText } from "../src/components/CoverageChip";
import { CoveragePanel } from "../src/components/CoveragePanel";
import { CodeEditor } from "../src/editor/CodeEditor";
import { MODE_APPROXIMATED_LABEL, NO_OP_PREFIX, UNKNOWN_PREFIX, gutterMarkers, referenceMarkers } from "../src/editor/markers";
import { FILE_SIZE_CAP, readFileAsText, shouldReadFile } from "../src/import/fileGate";
import { SPEC_CHECK_UNAVAILABLE, specCheckStub } from "../src/services/specCheckStub";
import { specCheckService } from "../src/services/specCheck";
import { assertProperty, fc } from "./helpers/fc";
import { renderWorkspace, staticSpecCheck, testServices } from "./helpers/render";

afterEach(() => {
  vi.useRealTimers();
});

const range = (line: number): SourceRange => ({ start: { line, col: 1 }, end: { line, col: 5 } });

describe("house-spec diagnostics", () => {
  it("calls the spec check once, 300 ms after the last edit", async () => {
    vi.useFakeTimers();
    const check = staticSpecCheck([]);
    renderWorkspace({ services: testServices({ specCheck: check }) });
    await act(async () => vi.advanceTimersByTime(300));
    check.calls.length = 0;
    const editor = screen.getByLabelText("house.ears");
    fireEvent.change(editor, { target: { value: "W" } });
    await act(async () => vi.advanceTimersByTime(200));
    fireEvent.change(editor, { target: { value: "WHEN" } });
    await act(async () => vi.advanceTimersByTime(299));
    expect(check.calls).toEqual([]);
    await act(async () => vi.advanceTimersByTime(1));
    expect(check.calls).toEqual(["WHEN"]);
  });

  it("shows the production stub message under the House spec heading", async () => {
    vi.useFakeTimers();
    renderWorkspace({ services: testServices({ specCheck: specCheckStub }) });
    await act(async () => vi.advanceTimersByTime(300));
    const section = screen.getByRole("region", { name: "House spec" });
    expect(within(section).getByRole("heading", { name: "House spec" })).toBeTruthy();
    expect(within(section).getByText(SPEC_CHECK_UNAVAILABLE)).toBeTruthy();
    expect(within(section).queryByText("Mock data")).toBeNull();
  });

  it("labels mock diagnostics and adds a focusable gutter marker", async () => {
    vi.useFakeTimers();
    const check = staticSpecCheck([{ severity: "warning", message: "Mock check: not a pattern.", range: { start: { line: 2, col: 1 }, end: { line: 2, col: 12 } } }]);
    renderWorkspace({ services: testServices({ specCheck: check }) });
    fireEvent.change(screen.getByLabelText("house.ears"), { target: { value: "WHEN x IS on, y SHALL be on WITHIN 5 seconds.\nturn it off" } });
    await act(async () => vi.advanceTimersByTime(300));
    const section = screen.getByRole("region", { name: "House spec" });
    expect(within(section).getAllByText("Mock data")).toHaveLength(1);
    const marker = screen.getByRole("button", { name: /^Line 2: Warning \(mock\): Mock check/ });
    fireEvent.click(marker);
    const editor = screen.getByLabelText("house.ears") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(editor);
    expect(editor.selectionStart).toBe("WHEN x IS on, y SHALL be on WITHIN 5 seconds.\n".length);
  });

  it("the real EARS check marks an unknown entity, without a mock label", async () => {
    vi.useFakeTimers();
    renderWorkspace({ services: testServices({ specCheck: specCheckService }) });
    fireEvent.change(screen.getByLabelText("house.ears"), { target: { value: "WHILE binary_sensor.nowhere IS on THE HOUSE SHALL NOT light.nowhere IS off FOR LONGER THAN 5 seconds" } });
    await act(async () => vi.advanceTimersByTime(300));
    const section = screen.getByRole("region", { name: "House spec" });
    expect(within(section).queryByText("Mock data")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Line 1: Error: .*binary_sensor\.nowhere/ }).length).toBeGreaterThan(0);
  });
});

describe("gutter markers on real parser output", () => {
  const labels = (yaml: string) => gutterMarkers(parseAutomations(yaml)).map((m) => [m.line, m.label] as const);

  it("marks invalid YAML at its line", () => {
    const markers = gutterMarkers(parseAutomations("- id: a\n  triggers: [\n"));
    expect(markers.some((m) => m.severity === "error" && m.label.startsWith("YAML syntax error"))).toBe(true);
  });

  it("marks an opaque trigger as unknown and an opaque action as a no-op", () => {
    const yaml = "- id: a\n  triggers:\n    - platform: template\n      value_template: \"{{ true }}\"\n  actions:\n    - service: notify.phone\n";
    const found = labels(yaml);
    expect(found.some(([line, label]) => line === 3 && label.startsWith(UNKNOWN_PREFIX))).toBe(true);
    expect(found.some(([line, label]) => line === 6 && label.startsWith(NO_OP_PREFIX))).toBe(true);
  });

  it("marks a !secret stub", () => {
    const ir = parseAutomations("- id: a\n  triggers:\n    - platform: state\n      entity_id: !secret door\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.a\n");
    const stub = ir.diagnostics.find((d) => d.message.includes("!secret"));
    expect(stub).toBeTruthy();
    expect(gutterMarkers(ir).some((m) => m.label.includes("!secret"))).toBe(true);
  });

  it("marks a queued mode as approximated", () => {
    const yaml = "- id: a\n  mode: queued\n  triggers:\n    - platform: state\n      entity_id: light.a\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.b\n";
    expect(labels(yaml).some(([line, label]) => line === 2 && label === MODE_APPROXIMATED_LABEL)).toBe(true);
  });

  it("marks a state trigger with attribute as unknown and a disabled action as a no-op, with one coverage item each", () => {
    const triggerIr = parseAutomations("- id: a\n  triggers:\n    - platform: state\n      entity_id: sensor.phone\n      attribute: battery_level\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.a\n");
    expect(gutterMarkers(triggerIr).some((m) => m.line === 3 && m.label === UNKNOWN_PREFIX + "state trigger with attribute")).toBe(true);
    expect(triggerIr.coverage.unsupported.filter((item) => item.range?.start.line === 3)).toHaveLength(1);

    const actionIr = parseAutomations("- id: b\n  triggers:\n    - platform: state\n      entity_id: light.a\n  actions:\n    - service: light.turn_on\n      enabled: false\n      target:\n        entity_id: light.b\n");
    expect(gutterMarkers(actionIr).some((m) => m.line === 6 && m.label === NO_OP_PREFIX + "action disabled (enabled: false)")).toBe(true);
    expect(actionIr.coverage.unsupported.filter((item) => item.range?.start.line === 6)).toHaveLength(1);
  });

  it("renders one labelled, focusable button per marked line", () => {
    const ir = parseAutomations("- id: a\n  triggers:\n    - platform: template\n      value_template: x\n  actions:\n    - service: notify.phone\n");
    render(<CodeEditor id="ed" label="ed" markers={gutterMarkers(ir)} onChange={() => {}} placeholder="" value={"- id: a\n  triggers:\n    - platform: template\n      value_template: x\n  actions:\n    - service: notify.phone\n"} />);
    const buttons = screen.getByTestId("ed-gutter").querySelectorAll("button");
    const lines = new Set(gutterMarkers(ir).map((m) => m.line));
    expect(buttons).toHaveLength(lines.size);
    for (const button of buttons) {
      expect(button.getAttribute("aria-label")).toMatch(/^Line \d+: /);
      expect(button.tabIndex).toBe(0);
    }
  });
});

// Generators for Property 1: small line numbers and reasons so duplicates are common.
const lineArb = fc.integer({ min: 1, max: 12 });
const reasonArb = fc.constantFrom("template trigger", "time condition", "notify action", "mode approximated as single", "value stubbed (!secret)");
const maybeRange = fc.option(lineArb.map(range), { nil: undefined });
const opaqueArb = fc.record({ kind: fc.constant("opaque" as const), reason: reasonArb, range: maybeRange });
const triggerArb: fc.Arbitrary<Trigger> = fc.oneof(
  opaqueArb,
  fc.record({ kind: fc.constant("state" as const), entityIds: fc.constant<string[]>(["light.a"]), range: maybeRange }),
);
const conditionArb: fc.Arbitrary<Condition> = fc.letrec<{ c: Condition }>((tie) => ({
  c: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    opaqueArb,
    fc.record({ kind: fc.constant("state" as const), entityId: fc.constant("light.a"), state: fc.constant<string[]>(["on"]), range: maybeRange }),
    fc.record({ kind: fc.constantFrom("and" as const, "or" as const, "not" as const), conditions: fc.array(tie("c"), { maxLength: 3 }), range: maybeRange }),
  ),
})).c;
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  opaqueArb,
  fc.record({ kind: fc.constant("service" as const), service: fc.constant("light.turn_on"), entityIds: fc.constant<string[]>(["light.a"]), range: maybeRange }),
  fc.record({ kind: fc.constant("delay" as const), duration: fc.nat(), range: maybeRange }),
);
const diagnosticArb: fc.Arbitrary<Diagnostic> = fc.record({
  severity: fc.constantFrom("error" as const, "warning" as const, "info" as const),
  message: fc.constantFrom("bad entity", "unknown key", "YAML syntax error: x", "mode \"queued\" is approximated as single"),
  range: maybeRange,
});
const irArb: fc.Arbitrary<IR> = fc.record({
  automations: fc.array(fc.record({
    id: fc.constantFrom("a", "b"),
    mode: fc.constantFrom("single" as const, "restart" as const, "queued" as const),
    triggers: fc.array(triggerArb, { maxLength: 3 }),
    conditions: fc.array(conditionArb, { maxLength: 3 }),
    actions: fc.array(actionArb, { maxLength: 3 }),
  }), { maxLength: 3 }),
  diagnostics: fc.array(diagnosticArb, { maxLength: 5 }),
  coverage: fc.record({
    supported: fc.nat(10),
    total: fc.nat(10),
    unsupported: fc.array(fc.record({ automationId: fc.constant("a"), reason: reasonArb, range: maybeRange }), { maxLength: 4 }),
  }),
});

describe("Property 1", () => {
  // Feature: ui-shell, Property 1: Gutter markers match the reference derivation
  it("gutter markers equal the reference (line, label) pairs, without duplicates", () => {
    assertProperty(fc.property(irArb, (ir) => {
      const key = (m: { line: number; label: string }) => `${m.line}|${m.label}`;
      const actual = gutterMarkers(ir).map(key);
      const expected = referenceMarkers(ir).map(key);
      expect(new Set(actual).size).toBe(actual.length);
      expect([...actual].sort()).toEqual([...expected].sort());
      for (const marker of gutterMarkers(ir)) {
        if (marker.source !== "coverage") continue;
        expect(marker.label.startsWith(UNKNOWN_PREFIX) || marker.label.startsWith(NO_OP_PREFIX) || marker.label === MODE_APPROXIMATED_LABEL).toBe(true);
      }
    }));
  });
});

describe("Property 4", () => {
  const coverageArb: fc.Arbitrary<Coverage> = fc.record({
    supported: fc.nat(50),
    extra: fc.integer({ min: 1, max: 50 }),
    unsupported: fc.array(fc.record({ automationId: fc.stringMatching(/^[a-z]{1,6}$/), reason: reasonArb, range: maybeRange }), { maxLength: 8 }),
  }).map(({ supported, extra, unsupported }) => ({ supported, total: supported + extra, unsupported }));

  // Feature: ui-shell, Property 4: Coverage chip and panel agree with Coverage
  it("chip text, status and panel entries agree with Coverage", () => {
    assertProperty(fc.property(coverageArb, (coverage) => {
      const { unmount } = render(<><CoverageChip coverage={coverage} onOpen={() => {}} /><CoveragePanel coverage={coverage} onSelectLine={() => {}} /></>);
      const chip = screen.getByRole("button", { name: coverageAccessibleName(coverage) });
      expect(chip.textContent).toBe(`Coverage ${coverage.supported}/${coverage.total}`);
      expect(coverageText(coverage)).toBe(`Coverage ${coverage.supported}/${coverage.total}`);
      expect(chip.getAttribute("data-status")).toBe(coverage.unsupported.length > 0 ? "warn" : "ok");
      expect(screen.queryAllByTestId("coverage-item")).toHaveLength(coverage.unsupported.length);
      unmount();
    }));
  });

  it("a coverage entry jumps to its line in the YAML editor", () => {
    vi.useFakeTimers();
    renderWorkspace({ sample: "hollow-house" });
    fireEvent.change(screen.getByLabelText("automations.yaml"), { target: { value: "- id: a\n  mode: queued\n  triggers:\n    - platform: state\n      entity_id: light.a\n  actions:\n    - service: light.turn_on\n      target:\n        entity_id: light.b\n" } });
    act(() => vi.advanceTimersByTime(300));
    fireEvent.click(screen.getAllByRole("button", { name: /^Coverage \d+\/\d+, 1 constructs not modelled$/ })[0]);
    const dialog = screen.getByRole("dialog", { name: "What we could read" });
    fireEvent.click(within(dialog).getByTestId("coverage-item").querySelector("button")!);
    const editor = screen.getByLabelText("automations.yaml") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(editor);
    expect(editor.selectionStart).toBe("- id: a\n".length);
  });
});

describe("Property 2", () => {
  // Feature: ui-shell, Property 2: File gate reads exactly the acceptable files
  it("reads a file if and only if the extension is accepted and the size is within the cap", () => {
    const nameArb = fc.tuple(fc.string({ maxLength: 8 }), fc.constantFrom(".yaml", ".YML", ".txt", ".json", ".yaml.exe", "", ".Yaml", ".tx")).map(([base, ext]) => base + ext);
    const sizeArb = fc.oneof(fc.integer({ min: 0, max: FILE_SIZE_CAP * 2 }), fc.constantFrom(FILE_SIZE_CAP, FILE_SIZE_CAP + 1, 0));
    assertProperty(fc.property(nameArb, sizeArb, (name, size) => {
      const readAsText = vi.spyOn(FileReader.prototype, "readAsText").mockImplementation(() => {});
      const onText = vi.fn();
      const accepted = /\.(yaml|yml|txt)$/.test(name.toLowerCase()) && size <= FILE_SIZE_CAP;
      const file = { name, size } as File;
      const gate = readFileAsText(file, onText, () => {});
      expect(gate.ok).toBe(accepted);
      expect(shouldReadFile(name, size).ok).toBe(accepted);
      expect(readAsText).toHaveBeenCalledTimes(accepted ? 1 : 0);
      expect(onText).not.toHaveBeenCalled();
      readAsText.mockRestore();
    }));
  });

  it("a rejected drop leaves the editor text unchanged and shows the alert", () => {
    renderWorkspace({ sample: "hollow-house" });
    const editor = screen.getByLabelText("automations.yaml") as HTMLTextAreaElement;
    const before = editor.value;
    const big = new File(["x"], "automations.yaml");
    Object.defineProperty(big, "size", { value: FILE_SIZE_CAP + 1 });
    fireEvent.drop(editor, { dataTransfer: { files: [big] } });
    expect(editor.value).toBe(before);
    expect(screen.getByRole("alert").textContent).toBe("automations.yaml is 2,097,153 bytes. The limit is 2,097,152 bytes.");
  });

  it("a read failure leaves the text unchanged and names the file", () => {
    vi.spyOn(FileReader.prototype, "readAsText").mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
    });
    renderWorkspace({ sample: "hollow-house" });
    const editor = screen.getByLabelText("automations.yaml") as HTMLTextAreaElement;
    const before = editor.value;
    fireEvent.drop(editor, { dataTransfer: { files: [new File(["x"], "mine.yaml")] } });
    expect(editor.value).toBe(before);
    expect(screen.getByRole("alert").textContent).toBe("mine.yaml could not be read.");
  });
});
