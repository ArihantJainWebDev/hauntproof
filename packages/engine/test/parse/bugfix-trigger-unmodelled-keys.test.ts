import { LineCounter, isMap, parseDocument } from "yaml";
import { describe, expect, it } from "vitest";
import { parseAutomations } from "../../src/parse";
import { countConditionConstructs, mapCondition } from "../../src/parse/conditions";
import { createCtx } from "../../src/parse/context";
import { classifyEnabled, enabledOpaqueReason } from "../../src/parse/enabled";
import { keyLabel } from "../../src/parse/keyWalk";
import { toSourceRange } from "../../src/parse/range";
import type { Automation, Diagnostic, SourceRange, Stub } from "../../src/types";

/**
 * Regression (spec trigger-unmodelled-keys, Property 1: Bug Condition). The parser dropped
 * trigger keys it does not model (`attribute`, `not_from`, `not_to`, `options`,
 * `value_template`, unknown keys), unknown condition keys, and every `enabled` value on
 * triggers, service and `delay` actions and conditions, without a CoverageItem. Each case
 * is one modelled construct carrying such a key. The expected result is one Opaque node at
 * the construct's range, exactly one CoverageItem, and the diagnostics of the same automation
 * without the offending keys and without `enabled` (the "twin"), compared with ranges
 * removed, plus the no-op warning for actions.
 *
 * Lines that carry an offending key (or `enabled`) end with OFFENDING; the twin drops them.
 */

const OFFENDING = "# offending";
const off = (line: string): string => `${line}  ${OFFENDING}`;

type Section = "triggers" | "conditions" | "actions";

const BASE: Record<Section, string[]> = {
  triggers: ["- trigger: state", "  entity_id: binary_sensor.m", '  to: "on"'],
  conditions: [],
  actions: ["- action: light.turn_on", "  target:", "    entity_id: light.hall"],
};

/** One automation with id `a` in modern syntax; `parts` replaces whole sections. */
function automation(parts: Partial<Record<Section, string[]>>): string {
  const p = { ...BASE, ...parts };
  const block = (key: Section): string[] =>
    p[key].length > 0 ? [`  ${key}:`, ...p[key].map((l) => `    ${l}`)] : [];
  return ["- id: a", ...block("triggers"), ...block("conditions"), ...block("actions"), ""].join("\n");
}

function twinOf(text: string): string {
  return text
    .split("\n")
    .filter((l) => !l.includes(OFFENDING))
    .join("\n");
}

/** Remove every `range` property, recursively (as in legacyModern.property.test.ts). */
function stripRanges(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripRanges);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k !== "range") out[k] = stripRanges(v);
    }
    return out;
  }
  return value;
}

type NodePath = Array<string | number>;

/** The IR node at `path` inside the first automation (IR keys match the modern YAML keys). */
function nodeAt(auto: Automation | undefined, path: NodePath): unknown {
  let cur: unknown = auto;
  for (const key of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

/** Source range of the YAML node at `path` inside the first automation, read independently. */
function rangeAt(text: string, path: NodePath): SourceRange | undefined {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
  const node = doc.getIn([0, ...path], true) as { range?: readonly number[] | null } | undefined;
  return toSourceRange(node?.range, lineCounter);
}

const STUB_DIAGNOSTIC: Diagnostic = {
  severity: "warning",
  message: "!secret value stubbed: its contents cannot be read here, so treated as a placeholder",
  suggestion: "Paste the referenced contents inline to analyse them.",
};

const noOpWarning = (reason: string): Diagnostic => ({
  severity: "warning",
  message: `action treated as a no-op: ${reason}`,
});

interface OpaqueCase {
  text: string;
  path: NodePath;
  reason: string;
  action?: boolean;
  stub?: boolean;
}

/** Asserts the node first, so on the unfixed parser the first failure shows the modelled node. */
function expectOpaque(c: OpaqueCase): void {
  const result = parseAutomations(c.text);
  const twin = parseAutomations(twinOf(c.text));
  const range = rangeAt(c.text, c.path);
  expect(range).toBeDefined();

  expect(nodeAt(result.automations[0], c.path)).toEqual({ kind: "opaque", reason: c.reason, range });
  expect(result.coverage.unsupported).toEqual([{ automationId: "a", reason: c.reason, range }]);
  expect(stripRanges(result.diagnostics)).toEqual(
    stripRanges([
      ...(c.stub ? [STUB_DIAGNOSTIC] : []),
      ...twin.diagnostics,
      ...(c.action ? [noOpWarning(c.reason)] : []),
    ]),
  );
}

const trig = (lines: string[]): string => automation({ triggers: lines });
const cond = (lines: string[]): string => automation({ conditions: lines });
const act = (lines: string[]): string => automation({ actions: lines });

const TEMPLATE_ENABLED = `enabled: "{{ is_state('input_boolean.away', 'on') }}"`;

describe("bugfix: unmodelled trigger and condition keys and non-true-like enabled make the construct Opaque", () => {
  // 1
  it("attribute on a state trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: sensor.phone", off("  attribute: battery_level"), '  to: "low"']),
      path: ["triggers", 0],
      reason: "state trigger with attribute",
    });
  });

  // 2
  it("attribute on a numeric_state trigger", () => {
    expectOpaque({
      text: trig(["- trigger: numeric_state", "  entity_id: sensor.x", off("  attribute: temperature"), "  above: 20"]),
      path: ["triggers", 0],
      reason: "numeric_state trigger with attribute",
    });
  });

  // 3
  it("not_from on a state trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: light.a", off("  not_from: unavailable"), '  to: "on"']),
      path: ["triggers", 0],
      reason: "state trigger with not_from",
    });
  });

  it("not_to on a state trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: light.a", off("  not_to: unavailable")]),
      path: ["triggers", 0],
      reason: "state trigger with not_to",
    });
  });

  // 4
  it("value_template on a numeric_state trigger", () => {
    expectOpaque({
      text: trig([
        "- trigger: numeric_state",
        "  entity_id: sensor.x",
        off('  value_template: "{{ state.attributes.t }}"'),
        "  above: 20",
      ]),
      path: ["triggers", 0],
      reason: "numeric_state trigger with value_template",
    });
  });

  // 5
  it("enabled: false on a trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: binary_sensor.m", '  to: "on"', off("  enabled: false")]),
      path: ["triggers", 0],
      reason: "trigger disabled (enabled: false)",
    });
  });

  // 6
  it("templated enabled on a trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: binary_sensor.m", '  to: "on"', off(`  ${TEMPLATE_ENABLED}`)]),
      path: ["triggers", 0],
      reason: "trigger with non-boolean enabled",
    });
  });

  // 7
  it("options with entity_id at the top level", () => {
    expectOpaque({
      text: trig([
        "- trigger: state",
        "  entity_id: binary_sensor.m",
        off("  options:"),
        off("    entity_id: binary_sensor.n"),
        '  to: "on"',
      ]),
      path: ["triggers", 0],
      reason: "state trigger with options",
    });
  });

  it("entity_id only inside options keeps invalid entity_id: missing and its error (passes before and after the fix)", () => {
    const text = trig(["- trigger: state", "  options:", "    entity_id: binary_sensor.m", '  to: "on"']);
    const result = parseAutomations(text);
    const range = rangeAt(text, ["triggers", 0]);
    expect(nodeAt(result.automations[0], ["triggers", 0])).toEqual({
      kind: "opaque",
      reason: "invalid entity_id: missing",
      range,
    });
    expect(result.coverage.unsupported).toEqual([{ automationId: "a", reason: "invalid entity_id: missing", range }]);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ severity: "error", message: "state trigger has no entity_id" })]),
    );
  });

  // 8
  it("unknown key fro on a state trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: binary_sensor.m", off('  fro: "off"'), '  to: "on"']),
      path: ["triggers", 0],
      reason: "state trigger with unknown key: fro",
    });
  });

  it("unknown key from on a numeric_state trigger", () => {
    expectOpaque({
      text: trig(["- trigger: numeric_state", "  entity_id: sensor.x", off("  from: 10"), "  above: 20"]),
      path: ["triggers", 0],
      reason: "numeric_state trigger with unknown key: from",
    });
  });

  it("unknown key match on a state trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: binary_sensor.m", off("  match: all"), '  to: "on"']),
      path: ["triggers", 0],
      reason: "state trigger with unknown key: match",
    });
  });

  it("merge key << on a state trigger", () => {
    expectOpaque({
      text: trig([
        "- trigger: state",
        "  alias: &t1 motion",
        "  entity_id: binary_sensor.m",
        off("  <<: *t1"),
        '  to: "on"',
      ]),
      path: ["triggers", 0],
      reason: "state trigger with unknown key: <<",
    });
  });

  // 9
  it("first offending key in document order: not_to then attribute", () => {
    expectOpaque({
      text: trig([
        "- trigger: state",
        "  entity_id: binary_sensor.m",
        off("  not_to: unavailable"),
        off("  attribute: battery_level"),
      ]),
      path: ["triggers", 0],
      reason: "state trigger with not_to",
    });
  });

  it("first offending key in document order: attribute then the integer key 2", () => {
    expectOpaque({
      text: trig([
        "- trigger: state",
        "  entity_id: binary_sensor.m",
        off("  attribute: battery_level"),
        off("  2: x"),
      ]),
      path: ["triggers", 0],
      reason: "state trigger with attribute",
    });
  });

  // 10
  it("service action with enabled: false", () => {
    expectOpaque({
      text: act(["- action: light.turn_on", "  target:", "    entity_id: light.hall", off("  enabled: false")]),
      path: ["actions", 0],
      reason: "action disabled (enabled: false)",
      action: true,
    });
  });

  it("service action with a templated enabled", () => {
    expectOpaque({
      text: act([
        "- action: light.turn_on",
        "  target:",
        "    entity_id: light.hall",
        off(`  enabled: "{{ is_state('input_boolean.guest', 'on') }}"`),
      ]),
      path: ["actions", 0],
      reason: "action with non-boolean enabled",
      action: true,
    });
  });

  // 11
  it("delay action with enabled: false", () => {
    expectOpaque({
      text: act(["- delay: 5", off("  enabled: false")]),
      path: ["actions", 0],
      reason: "action disabled (enabled: false)",
      action: true,
    });
  });

  it("delay action with a templated enabled", () => {
    expectOpaque({
      text: act(["- delay: 5", off(`  ${TEMPLATE_ENABLED}`)]),
      path: ["actions", 0],
      reason: "action with non-boolean enabled",
      action: true,
    });
  });

  // 12
  const enabledLines = [
    { label: "enabled: false", line: "enabled: false", reason: "condition disabled (enabled: false)" },
    { label: "templated enabled", line: TEMPLATE_ENABLED, reason: "condition with non-boolean enabled" },
  ];
  const conditionShapes: Array<{ label: string; build: (enabled: string) => string[]; path: NodePath }> = [
    {
      label: "state leaf",
      build: (e) => ["- condition: state", "  entity_id: binary_sensor.m", '  state: "on"', off(`  ${e}`)],
      path: ["conditions", 0],
    },
    {
      label: "numeric_state leaf",
      build: (e) => ["- condition: numeric_state", "  entity_id: sensor.x", "  above: 20", off(`  ${e}`)],
      path: ["conditions", 0],
    },
    ...(["and", "or", "not"] as const).map((kind) => ({
      label: `${kind} compound`,
      build: (e: string) => [
        `- condition: ${kind}`,
        off(`  ${e}`),
        "  conditions:",
        "    - condition: state",
        "      entity_id: binary_sensor.m",
        '      state: "on"',
      ],
      path: ["conditions", 0] as NodePath,
    })),
    {
      label: "state leaf nested inside an and",
      build: (e) => [
        "- condition: and",
        "  conditions:",
        "    - condition: state",
        "      entity_id: binary_sensor.m",
        '      state: "on"',
        off(`      ${e}`),
      ],
      path: ["conditions", 0, "conditions", 0],
    },
  ];
  const conditionCases = conditionShapes.flatMap((shape) =>
    enabledLines.map((en) => ({ name: `${en.label} on a ${shape.label}`, shape, en })),
  );

  it.each(conditionCases)("condition: $name", ({ shape, en }) => {
    const text = cond(shape.build(en.line));
    expectOpaque({ text, path: shape.path, reason: en.reason });
    if (shape.path.length > 2) {
      expect(nodeAt(parseAutomations(text).automations[0], ["conditions", 0])).toMatchObject({ kind: "and" });
    }
  });

  // 13
  it("disabled compound with children: one Opaque, no child CoverageItem, child diagnostics kept", () => {
    const text = cond([
      "- condition: or",
      off("  enabled: false"),
      "  conditions:",
      "    - condition: template",
      '      value_template: "{{ true }}"',
      "    - condition: state",
      '      state: "on"',
    ]);
    const result = parseAutomations(text);
    const range = rangeAt(text, ["conditions", 0]);
    expect(nodeAt(result.automations[0], ["conditions", 0])).toEqual({
      kind: "opaque",
      reason: "condition disabled (enabled: false)",
      range,
    });
    expect(result.coverage.unsupported.map((u) => u.reason)).toEqual(["condition disabled (enabled: false)"]);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ severity: "error", message: "state condition has no entity_id" })]),
    );
  });

  // 14
  it("Stub enabled on a trigger", () => {
    expectOpaque({
      text: trig(["- trigger: state", "  entity_id: binary_sensor.m", '  to: "on"', off("  enabled: !secret flag")]),
      path: ["triggers", 0],
      reason: "value stubbed (!secret)",
      stub: true,
    });
  });

  it("Stub enabled on a service action", () => {
    expectOpaque({
      text: act(["- action: light.turn_on", "  target:", "    entity_id: light.hall", off("  enabled: !secret flag")]),
      path: ["actions", 0],
      reason: "value stubbed (!secret)",
      action: true,
      stub: true,
    });
  });

  it("Stub enabled on a state leaf", () => {
    expectOpaque({
      text: cond(["- condition: state", "  entity_id: binary_sensor.m", '  state: "on"', off("  enabled: !secret flag")]),
      path: ["conditions", 0],
      reason: "value stubbed (!secret)",
      stub: true,
    });
  });

  // 15
  const unknownConditionKeys: Array<{ name: string; lines: string[]; reason: string }> = [
    {
      name: "value_template on state",
      lines: ["- condition: state", "  entity_id: binary_sensor.m", '  state: "on"', off('  value_template: "{{ true }}"')],
      reason: "state condition with unknown key: value_template",
    },
    {
      name: "for on numeric_state",
      lines: ["- condition: numeric_state", "  entity_id: sensor.x", "  above: 20", off("  for: 5")],
      reason: "numeric_state condition with unknown key: for",
    },
    {
      name: "id on state",
      lines: ["- condition: state", "  entity_id: binary_sensor.m", '  state: "on"', off("  id: x")],
      reason: "state condition with unknown key: id",
    },
    {
      name: "entity_id on and",
      lines: [
        "- condition: and",
        off("  entity_id: binary_sensor.m"),
        "  conditions:",
        "    - condition: state",
        "      entity_id: binary_sensor.m",
        '      state: "on"',
      ],
      reason: "and condition with unknown key: entity_id",
    },
    {
      name: "<< on or",
      lines: [
        "- condition: or",
        "  alias: &c1 check",
        off("  <<: *c1"),
        "  conditions:",
        "    - condition: state",
        "      entity_id: binary_sensor.m",
        '      state: "on"',
      ],
      reason: "or condition with unknown key: <<",
    },
    {
      name: "the typo conditons on a not that also has conditions",
      lines: [
        "- condition: not",
        "  conditions:",
        "    - condition: state",
        "      entity_id: binary_sensor.m",
        '      state: "on"',
        off("  conditons:"),
        off("    - condition: state"),
        off("      entity_id: binary_sensor.n"),
        off('      state: "on"'),
      ],
      reason: "not condition with unknown key: conditons",
    },
  ];

  it.each(unknownConditionKeys)("unknown condition key: $name", ({ lines, reason }) => {
    expectOpaque({ text: cond(lines), path: ["conditions", 0], reason });
  });

  // 16
  it("unknown key options on a state leaf nested inside an and", () => {
    const text = cond([
      "- condition: and",
      "  conditions:",
      "    - condition: state",
      "      entity_id: binary_sensor.m",
      '      state: "on"',
      off("      options:"),
      off("        entity_id: binary_sensor.n"),
    ]);
    expectOpaque({ text, path: ["conditions", 0, "conditions", 0], reason: "state condition with unknown key: options" });
    expect(nodeAt(parseAutomations(text).automations[0], ["conditions", 0])).toMatchObject({ kind: "and" });
  });

  it("unknown key id on a state leaf with a list entity_id gives one Opaque, not an expanded and", () => {
    expectOpaque({
      text: cond([
        "- condition: state",
        "  entity_id: [binary_sensor.a, binary_sensor.b]",
        '  state: "on"',
        off("  id: x"),
      ]),
      path: ["conditions", 0],
      reason: "state condition with unknown key: id",
    });
  });

  // 17
  it("compound with an unknown key and children: one Opaque, no child CoverageItem, child diagnostics kept", () => {
    const text = cond([
      "- condition: or",
      off("  id: x"),
      "  conditions:",
      "    - condition: template",
      '      value_template: "{{ true }}"',
      "    - condition: state",
      '      state: "on"',
    ]);
    const result = parseAutomations(text);
    const range = rangeAt(text, ["conditions", 0]);
    expect(nodeAt(result.automations[0], ["conditions", 0])).toEqual({
      kind: "opaque",
      reason: "or condition with unknown key: id",
      range,
    });
    expect(result.coverage.unsupported.map((u) => u.reason)).toEqual(["or condition with unknown key: id"]);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ severity: "error", message: "state condition has no entity_id" })]),
    );
  });

  // 18
  it("condition order: enabled: false then foo: 1", () => {
    expectOpaque({
      text: cond([
        "- condition: state",
        "  entity_id: binary_sensor.m",
        '  state: "on"',
        off("  enabled: false"),
        off("  foo: 1"),
      ]),
      path: ["conditions", 0],
      reason: "condition disabled (enabled: false)",
    });
  });

  it("condition order: foo: 1 then enabled: false", () => {
    expectOpaque({
      text: cond([
        "- condition: state",
        "  entity_id: binary_sensor.m",
        '  state: "on"',
        off("  foo: 1"),
        off("  enabled: false"),
      ]),
      path: ["conditions", 0],
      reason: "state condition with unknown key: foo",
    });
  });

  it("condition order: match: any then foo: 1 (match is not offending)", () => {
    expectOpaque({
      text: cond([
        "- condition: state",
        "  entity_id: binary_sensor.m",
        '  state: "on"',
        "  match: any",
        off("  foo: 1"),
      ]),
      path: ["conditions", 0],
      reason: "state condition with unknown key: foo",
    });
  });
});

// ---------------------------------------------------------------------------
// Fixed examples (design "Unit Tests", task 5.7). In this part, lines marked with `off(...)`
// are the inserted keys; the twin is the same text without them.
// ---------------------------------------------------------------------------

const messages = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map((d) => `${d.severity}: ${d.message}`);
const STUB_MESSAGE = `warning: ${STUB_DIAGNOSTIC.message}`;
const noOpMessage = (reason: string): string => `warning: action treated as a no-op: ${reason}`;

/** The expanded `and` of `entity_id: [binary_sensor.a, binary_sensor.b]` with `state: "on"`, ranges removed. */
const EXPANDED_AB = {
  kind: "and",
  conditions: [
    { kind: "state", entityId: "binary_sensor.a", state: ["on"] },
    { kind: "state", entityId: "binary_sensor.b", state: ["on"] },
  ],
};

/** The parse equals the twin's with ranges removed, and nothing is unsupported. */
function expectTwinParse(text: string, extraLeadingDiagnostics: Diagnostic[] = []): ReturnType<typeof parseAutomations> {
  const result = parseAutomations(text);
  const twin = parseAutomations(twinOf(text));
  expect(stripRanges(result.automations)).toEqual(stripRanges(twin.automations));
  expect(result.coverage.unsupported).toEqual([]);
  expect(twin.coverage.unsupported).toEqual([]);
  expect(result.coverage.total).toBe(twin.coverage.total);
  expect(result.coverage.supported).toBe(twin.coverage.supported);
  expect(stripRanges(result.diagnostics)).toEqual(stripRanges([...extraLeadingDiagnostics, ...twin.diagnostics]));
  return result;
}

describe("fixed examples that hold before and after the fix", () => {
  describe("Section C: already-Opaque constructs keep their reason and diagnostics", () => {
    interface KeptCase {
      name: string;
      text: string;
      path: NodePath;
      reason: string;
      diagnostics: string[];
    }

    const triggerCases: KeptCase[] = [
      {
        name: "template trigger with attribute",
        text: trig(["- trigger: template", '  value_template: "{{ true }}"', off("  attribute: battery")]),
        path: ["triggers", 0],
        reason: "unsupported trigger type: template",
        diagnostics: [],
      },
      {
        name: "state trigger without entity_id plus not_from",
        text: trig(["- trigger: state", '  to: "on"', off('  not_from: "off"')]),
        path: ["triggers", 0],
        reason: "invalid entity_id: missing",
        diagnostics: ["error: state trigger has no entity_id"],
      },
      {
        name: "state trigger with from: {a: 1} plus enabled: false",
        text: trig(["- trigger: state", "  entity_id: binary_sensor.m", "  from: {a: 1}", off("  enabled: false")]),
        path: ["triggers", 0],
        reason: "invalid from value",
        diagnostics: ["error: from must be a string or a list of strings"],
      },
      {
        name: "numeric_state trigger with above: hot plus value_template",
        text: trig(["- trigger: numeric_state", "  entity_id: sensor.t", "  above: hot", off('  value_template: "{{ 1 }}"')]),
        path: ["triggers", 0],
        reason: "invalid above value",
        diagnostics: ["error: above must be a number"],
      },
      {
        name: "Stub entity_id plus options",
        text: trig(["- trigger: state", "  entity_id: !secret e", off("  options: {x: 1}")]),
        path: ["triggers", 0],
        reason: "value stubbed (!secret)",
        diagnostics: [STUB_MESSAGE],
      },
    ];

    const actionCases: KeptCase[] = [
      {
        name: "choose action with enabled: false",
        text: act(["- choose: []", off("  enabled: false")]),
        reason: "unsupported action type: choose",
        diagnostics: [],
      },
      {
        name: "template delay with enabled: false",
        text: act(['- delay: "{{ d }}"', off("  enabled: false")]),
        reason: "duration is a template",
        diagnostics: [],
      },
      {
        name: "notify.phone action with enabled: false",
        text: act(["- action: notify.phone", off("  enabled: false")]),
        reason: "unsupported service notify.phone",
        diagnostics: [],
      },
      {
        name: "Stub entity action with enabled: false",
        text: act(["- action: light.turn_on", "  entity_id: !secret e", off("  enabled: false")]),
        reason: "value stubbed (!secret)",
        diagnostics: [STUB_MESSAGE],
      },
    ].map((c) => ({ ...c, path: ["actions", 0], diagnostics: [...c.diagnostics, noOpMessage(c.reason)] }));

    const conditionBases: Array<{ name: string; lines: string[]; reason: string; diagnostics: string[] }> = [
      {
        name: "template condition",
        lines: ["- condition: template", '  value_template: "{{ true }}"'],
        reason: "unsupported condition type: template",
        diagnostics: [],
      },
      {
        name: "state condition with attribute",
        lines: ["- condition: state", "  entity_id: binary_sensor.m", "  attribute: a", '  state: "on"'],
        reason: "state condition with attribute",
        diagnostics: [],
      },
      {
        name: "and without conditions",
        lines: ["- condition: and"],
        reason: "and condition without conditions",
        diagnostics: [],
      },
      {
        name: "Stub condition",
        lines: ["- condition: !secret c"],
        reason: "value stubbed (!secret)",
        diagnostics: [STUB_MESSAGE],
      },
      {
        name: "and: shorthand",
        lines: ['- and: [{condition: state, entity_id: binary_sensor.m, state: "on"}]'],
        reason: "condition without a type",
        diagnostics: [],
      },
    ];
    const conditionExtras = ["enabled: false", "foo: 1", "match: any"];
    const conditionCases: KeptCase[] = [
      ...conditionExtras.flatMap((extra) =>
        conditionBases.map((b) => ({
          name: `${b.name} with ${extra}`,
          text: cond([...b.lines, off(`  ${extra}`)]),
          path: ["conditions", 0],
          reason: b.reason,
          diagnostics: b.diagnostics,
        })),
      ),
      {
        name: "state condition without entity_id plus id: x",
        text: cond(["- condition: state", '  state: "on"', off("  id: x")]),
        path: ["conditions", 0],
        reason: "invalid entity_id: missing",
        diagnostics: ["error: state condition has no entity_id"],
      },
      {
        name: "numeric_state condition without a bound plus for: 5",
        text: cond(["- condition: numeric_state", "  entity_id: sensor.t", off("  for: 5")]),
        path: ["conditions", 0],
        reason: "numeric_state condition without above or below",
        diagnostics: [],
      },
    ];

    it.each([...triggerCases, ...actionCases, ...conditionCases])("$name", (c) => {
      const result = parseAutomations(c.text);
      const twin = parseAutomations(twinOf(c.text));
      const range = rangeAt(c.text, c.path);
      expect(range).toBeDefined();
      expect(nodeAt(result.automations[0], c.path)).toEqual({ kind: "opaque", reason: c.reason, range });
      expect(result.coverage.unsupported).toEqual([{ automationId: "a", reason: c.reason, range }]);
      expect(messages(result.diagnostics)).toEqual(c.diagnostics);
      expect(stripRanges(result.diagnostics)).toEqual(stripRanges(twin.diagnostics));
    });
  });

  describe("neutral keys and true-like enabled give the twin's IR", () => {
    const TRUE_LIKE_ENABLED = ["true", '"on"', '" YES "', "1", "-3.5", ".inf", ".nan"];
    const sites: Array<{ site: string; build: (enabled: string) => string; expanded?: true }> = [
      {
        site: "state trigger",
        build: (v) =>
          trig([
            "- trigger: state",
            off("  id: t1"),
            "  entity_id: binary_sensor.m",
            off("  alias: motion"),
            '  to: "on"',
            off("  variables: {x: 1}"),
            off("  note: n"),
            off(`  enabled: ${v}`),
          ]),
      },
      {
        site: "service action",
        build: (v) =>
          act(["- action: light.turn_on", off("  alias: hall on"), "  target:", "    entity_id: light.hall", off(`  enabled: ${v}`)]),
      },
      {
        site: "delay action",
        build: (v) => act(["- delay: 5", off("  alias: wait"), off(`  enabled: ${v}`)]),
      },
      {
        site: "state leaf with an entity list",
        build: (v) =>
          cond([
            "- condition: state",
            off("  alias: both"),
            "  entity_id: [binary_sensor.a, binary_sensor.b]",
            '  state: "on"',
            off("  note: n"),
            off(`  enabled: ${v}`),
          ]),
        expanded: true,
      },
      {
        site: "or compound",
        build: (v) =>
          cond([
            "- condition: or",
            off("  alias: either"),
            off(`  enabled: ${v}`),
            "  conditions:",
            "    - condition: state",
            "      entity_id: binary_sensor.m",
            '      state: "on"',
            off("  note: n"),
          ]),
      },
    ];
    const cases = sites.flatMap((s) => TRUE_LIKE_ENABLED.map((enabled) => ({ ...s, enabled })));

    it.each(cases)("$site with enabled: $enabled", ({ build, enabled, expanded }) => {
      const result = expectTwinParse(build(enabled));
      if (expanded) expect(stripRanges(result.automations[0]?.conditions[0])).toEqual(EXPANDED_AB);
    });
  });

  it("a trigger with both trigger: and platform: keeps its warning", () => {
    const text = trig(["- trigger: state", "  platform: state", "  entity_id: binary_sensor.m", '  to: "on"']);
    const result = parseAutomations(text);
    expect(stripRanges(result.automations[0]?.triggers[0])).toEqual({
      kind: "state",
      entityIds: ["binary_sensor.m"],
      to: ["on"],
    });
    expect(result.coverage.unsupported).toEqual([]);
    expect(messages(result.diagnostics)).toEqual([
      'warning: both "platform" and "trigger" are present; using "trigger" and ignoring "platform"',
    ]);
  });

  describe("3.17 condition steps", () => {
    const SHORTHAND_CHILD = '[{condition: state, entity_id: binary_sensor.m, state: "on"}]';
    const kinds: Array<{ key: string; lines: string[] }> = [
      { key: "condition", lines: ["- condition: state", "  entity_id: binary_sensor.m", '  state: "on"'] },
      ...["and", "or", "not"].map((key) => ({ key, lines: [`- ${key}: ${SHORTHAND_CHILD}`] })),
    ];
    const enabledValues: Array<{ label: string; line?: string; stub?: true }> = [
      { label: "absent" },
      { label: "false", line: "enabled: false" },
      { label: "true", line: "enabled: true" },
      { label: "a template", line: `enabled: "{{ is_state('input_boolean.guest', 'on') }}"` },
      { label: "!secret flag", line: "enabled: !secret flag", stub: true },
    ];
    const cases: Array<{ name: string; key: string; step: string[]; stub: boolean }> = [
      ...kinds.flatMap((k) =>
        enabledValues.map((e) => ({
          name: `${k.key} step with enabled ${e.label}`,
          key: k.key,
          step: e.line === undefined ? k.lines : [...k.lines, `  ${e.line}`],
          stub: e.stub === true,
        })),
      ),
      {
        name: "enabled: false written before condition:",
        key: "condition",
        step: ["- enabled: false", "  condition: state", "  entity_id: binary_sensor.m", '  state: "on"'],
        stub: false,
      },
      {
        name: "enabled: false written before and:",
        key: "and",
        step: ["- enabled: false", `  and: ${SHORTHAND_CHILD}`],
        stub: false,
      },
    ];

    it("has the 22 cases of the 3.17 matrix", () => {
      expect(cases).toHaveLength(22);
    });

    it.each(cases)("$name", ({ key, step, stub }) => {
      const text = act([
        "- action: light.turn_on",
        "  target:",
        "    entity_id: light.hall",
        ...step,
        "- action: light.turn_off",
        "  target:",
        "    entity_id: light.hall",
      ]);
      const result = parseAutomations(text);
      const auto = result.automations[0];
      const range = rangeAt(text, ["actions", 1]);
      const reason = `unsupported action type: ${key}`;
      expect(range).toBeDefined();
      expect(auto?.actions[1]).toEqual({ kind: "opaque", reason, range });
      expect(result.coverage.unsupported).toEqual([{ automationId: "a", reason, range }]);
      expect(stripRanges(result.diagnostics)).toEqual(
        stripRanges([...(stub ? [STUB_DIAGNOSTIC] : []), noOpWarning(reason)]),
      );
      expect(result.diagnostics.at(-1)?.range).toEqual(range);
      expect(stripRanges(auto?.actions[0])).toEqual({ kind: "service", service: "light.turn_on", entityIds: ["light.hall"] });
      expect(stripRanges(auto?.actions[2])).toEqual({ kind: "service", service: "light.turn_off", entityIds: ["light.hall"] });
    });
  });

  describe("3.21 match", () => {
    const listCondition = (match: string): string =>
      cond([
        "- condition: state",
        "  entity_id: [binary_sensor.a, binary_sensor.b]",
        '  state: "on"',
        off(`  match: ${match}`),
      ]);

    it.each(["any", "all", "ANY", "1", "!secret m"])(
      "match: %s parses exactly as the condition without match",
      (match) => {
        const text = listCondition(match);
        const result = expectTwinParse(text, match.startsWith("!secret") ? [STUB_DIAGNOSTIC] : []);
        expect(stripRanges(result.automations[0]?.conditions)).toEqual([EXPANDED_AB]);
      },
    );

    it.each(["any", "all"])("match: %s still parses as before the fix", (match) => {
      const result = parseAutomations(listCondition(match));
      expect(stripRanges(result.automations[0]?.conditions)).toEqual([EXPANDED_AB]);
      expect(result.coverage).toEqual({ supported: 4, total: 4, unsupported: [] });
      expect(result.diagnostics).toEqual([]);
    });
  });

  describe("Section E: match and neutral condition keys keep their parse", () => {
    const E_MATCH = ["all", "ALL", "All", "any", "ANY", '" all"', "1", "[all]", "!secret m"];
    const positions: Array<{ where: string; build: (ids: string, match: string) => string[] }> = [
      {
        where: "top level",
        build: (ids, m) => ["- condition: state", `  entity_id: ${ids}`, '  state: "on"', off(`  match: ${m}`)],
      },
      {
        where: "nested in an and",
        build: (ids, m) => [
          "- condition: and",
          "  conditions:",
          "    - condition: state",
          `      entity_id: ${ids}`,
          '      state: "on"',
          off(`      match: ${m}`),
        ],
      },
    ];
    const entityForms = ["binary_sensor.a", "[binary_sensor.a, binary_sensor.b]"];
    const matchCases = positions.flatMap((p) =>
      entityForms.flatMap((ids) => E_MATCH.map((match) => ({ where: p.where, ids, match, lines: p.build(ids, match) }))),
    );

    it.each(matchCases)("$where, entity_id: $ids, match: $match", ({ lines, match }) => {
      expectTwinParse(cond(lines), match.startsWith("!secret") ? [STUB_DIAGNOSTIC] : []);
    });

    const leaf = ["    - condition: state", "      entity_id: binary_sensor.m", '      state: "on"'];
    const named: Array<{ type: string; lines: string[] }> = [
      { type: "state", lines: ["- condition: state", "  entity_id: binary_sensor.m", '  state: "on"'] },
      { type: "numeric_state", lines: ["- condition: numeric_state", "  entity_id: sensor.t", "  above: 5"] },
      ...["and", "or", "not"].map((type) => ({ type, lines: [`- condition: ${type}`, "  conditions:", ...leaf] })),
    ];

    it.each(named)("$type condition with alias and note gives the twin's IR", ({ lines }) => {
      expectTwinParse(cond([...lines, off('  alias: "a"'), off('  note: "n"')]));
    });
  });
});

describe("fixed examples for the fixed code", () => {
  it("classifyEnabled classifies like cv.boolean", () => {
    const offValues: unknown[] = [false, 0, -0, 0.0, "off", " Disable\t", "NO", "\x1coff"];
    const onValues: unknown[] = [true, 2, NaN, Infinity, "enable", "1"];
    const otherValues: unknown[] = [null, "", "maybe", "2", "{{ x }}", [], {}, "\ufeffoff"];
    offValues.forEach((v, i) => expect(classifyEnabled(v), `off[${i}]`).toEqual({ kind: "off" }));
    onValues.forEach((v, i) => expect(classifyEnabled(v), `on[${i}]`).toEqual({ kind: "on" }));
    otherValues.forEach((v, i) => expect(classifyEnabled(v), `other[${i}]`).toEqual({ kind: "other" }));
    const stub: Stub = { kind: "stub", tag: "!secret" };
    expect(classifyEnabled(stub)).toEqual({ kind: "stub", stub });
  });

  it("enabledOpaqueReason gives the six reason strings", () => {
    expect(enabledOpaqueReason("trigger", "off")).toBe("trigger disabled (enabled: false)");
    expect(enabledOpaqueReason("trigger", "other")).toBe("trigger with non-boolean enabled");
    expect(enabledOpaqueReason("action", "off")).toBe("action disabled (enabled: false)");
    expect(enabledOpaqueReason("action", "other")).toBe("action with non-boolean enabled");
    expect(enabledOpaqueReason("condition", "off")).toBe("condition disabled (enabled: false)");
    expect(enabledOpaqueReason("condition", "other")).toBe("condition with non-boolean enabled");
  });

  it("light.turn_on on foo.bar with enabled: false keeps the domain warning, followed by the no-op warning", () => {
    const text = act(["- action: light.turn_on", "  target:", "    entity_id: foo.bar", off("  enabled: false")]);
    expectOpaque({ text, path: ["actions", 0], reason: "action disabled (enabled: false)", action: true });
    expect(messages(parseAutomations(text).diagnostics)).toEqual([
      'warning: unknown entity domain "foo" in entity_id "foo.bar"',
      noOpMessage("action disabled (enabled: false)"),
    ]);
  });

  it("a disabled and nested in a disabled or: one Opaque, one CoverageItem, nested diagnostics kept", () => {
    const text = cond([
      "- condition: or",
      off("  enabled: false"),
      "  conditions:",
      "    - condition: and",
      off("      enabled: false"),
      "      conditions:",
      "        - condition: state",
      '          state: "on"',
    ]);
    expectOpaque({ text, path: ["conditions", 0], reason: "condition disabled (enabled: false)" });
    expect(messages(parseAutomations(text).diagnostics)).toEqual(["error: state condition has no entity_id"]);
  });

  it("a disabled and inside an enabled not: the not stays modelled and counts 2 Constructs", () => {
    const lineCounter = new LineCounter();
    const doc = parseDocument(
      [
        "condition: not",
        "conditions:",
        "  - condition: and",
        "    enabled: false",
        "    conditions:",
        "      - condition: state",
        "        entity_id: binary_sensor.m",
        '        state: "on"',
        "",
      ].join("\n"),
      { lineCounter },
    );
    expect(isMap(doc.contents)).toBe(true);
    const ctx = createCtx();
    const condition = mapCondition(doc.contents, ctx, "a", { lineCounter, doc }, ["conditions", 0]);
    expect(condition.kind).toBe("not");
    if (condition.kind !== "not") return;
    expect(condition.conditions).toHaveLength(1);
    expect(condition.conditions[0]).toMatchObject({ kind: "opaque", reason: "condition disabled (enabled: false)" });
    expect(countConditionConstructs(condition, ctx)).toBe(2);
    expect(ctx.unsupported.map((u) => u.reason)).toEqual(["condition disabled (enabled: false)"]);
  });

  it("coverage.total of the disabled compound is 2 lower than its twin's and coverage.supported is 1 lower", () => {
    const text = cond([
      "- condition: or",
      off("  enabled: false"),
      "  conditions:",
      "    - condition: template",
      '      value_template: "{{ true }}"',
      "    - condition: state",
      '      state: "on"',
    ]);
    const result = parseAutomations(text);
    const twin = parseAutomations(twinOf(text));
    const fixed = result.coverage;
    expect(fixed.total).toBe(twin.coverage.total - 2);
    expect(fixed.unsupported).toHaveLength(1);
    expect(fixed.supported).toBe(fixed.total - fixed.unsupported.length);
  });

  it("keyLabel gives <<, 2, (empty key) and (non-scalar key)", () => {
    const doc = parseDocument("<<: 1\n2: x\n? \n: y\n? [a]\n: z\n");
    expect(doc.errors).toEqual([]);
    const map = doc.contents;
    if (!isMap(map)) throw new Error("expected a mapping");
    expect(map.items.map((p) => keyLabel(p.key))).toEqual(["<<", "2", "(empty key)", "(non-scalar key)"]);
    expect(keyLabel(null)).toBe("(empty key)");
  });

  it("an unknown key on an and nested in an enabled not: the not stays modelled", () => {
    const text = cond([
      "- condition: not",
      "  conditions:",
      "    - condition: and",
      off("      foo: 1"),
      "      conditions:",
      "        - condition: state",
      "          entity_id: binary_sensor.m",
      '          state: "on"',
    ]);
    expectOpaque({ text, path: ["conditions", 0, "conditions", 0], reason: "and condition with unknown key: foo" });
    expect(nodeAt(parseAutomations(text).automations[0], ["conditions", 0])).toMatchObject({ kind: "not" });
  });
});
