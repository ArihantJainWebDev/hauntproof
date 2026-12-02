import fc from "fast-check";
import { describe, it } from "vitest";
import { parseAutomations } from "../../src/parse";
import type { Action, Automation, Condition, IR } from "../../src/types";
import { fcConfig } from "../helpers/fc";

// Feature: ingest-and-ir, Property 4: Coverage invariant
// **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.8, 11.9**

function countOpaqueConditions(conditions: Condition[]): number {
  let n = 0;
  for (const c of conditions) {
    if (c.kind === "opaque") n += 1;
    else if (c.kind === "and" || c.kind === "or" || c.kind === "not") n += countOpaqueConditions(c.conditions);
  }
  return n;
}

function countOpaque(a: Automation): number {
  return (
    a.triggers.filter((t) => t.kind === "opaque").length +
    countOpaqueConditions(a.conditions) +
    a.actions.filter((x: Action) => x.kind === "opaque").length
  );
}

function checkInvariant(ir: IR): void {
  const { total, supported, unsupported } = ir.coverage;
  if (total - supported !== unsupported.length) {
    throw new Error(`total - supported (${total - supported}) !== unsupported.length (${unsupported.length})`);
  }
  if (supported > total) throw new Error(`supported ${supported} > total ${total}`);
  if (supported < 0) throw new Error(`supported ${supported} < 0`);
  const expected = ir.automations.reduce((sum, a) => sum + countOpaque(a) + (a.modeApproximated === true ? 1 : 0), 0);
  if (unsupported.length !== expected) {
    throw new Error(`unsupported.length ${unsupported.length} !== opaque nodes + approximated modes ${expected}`);
  }
}

// ---------------------------------------------------------------------------
// Generators. Fragments are rendered as YAML flow text (JSON is valid YAML),
// with raw snippets for custom tags.
// ---------------------------------------------------------------------------

const j = (v: unknown): string => JSON.stringify(v);

const name = fc.stringMatching(/^[a-z][a-z0-9_]{0,8}$/);
const entityId = fc
  .tuple(fc.constantFrom("sensor", "binary_sensor", "light", "switch", "input_boolean", "lock", "climate", "fan"), name)
  .map(([d, n]) => `${d}.${n}`);
const entityIdValue = fc.oneof(
  { weight: 4, arbitrary: entityId.map(j) },
  { weight: 3, arbitrary: fc.array(entityId, { minLength: 0, maxLength: 4 }).map(j) },
  { weight: 1, arbitrary: fc.constantFrom('"all"', '"none"', "[1, 2]", "null", "!secret my_entity", "[!secret a, light.x]") },
);
const stateValue = fc.oneof(
  name.map(j),
  fc.array(name, { minLength: 1, maxLength: 3 }).map(j),
  fc.constant("!secret st"),
);
const num = fc.oneof(fc.integer({ min: -500, max: 500 }).map(String), fc.constant('"abc"'), fc.constant("!input lvl"));
const duration = fc.oneof(
  fc.integer({ min: -5, max: 3600 }).map(String),
  fc.constantFrom(
    '"00:00:05"',
    '"1:30"',
    '"5"',
    '"{{ states(\'input_number.x\') }}"',
    '"{% if true %}5{% endif %}"',
    '{"minutes": 2}',
    '{"minutes": -2}',
    '{"bogus": 1}',
    "{}",
    "true",
    "null",
    "!input dur",
  ),
);

// Spec trigger-unmodelled-keys (design Property 5): optional extra keys on modelled
// triggers, actions and conditions. Each fragment starts with ", " and keys are unique.
const enabledValue = fc.constantFrom(
  "true", '"on"', '" Yes"', "1", ".nan", // true-like
  "false", '"off"', "0", '"disable"', // false-like
  '"{{ is_state(\'input_boolean.away\', \'on\') }}"', '"maybe"', "null", "[]", // other
  "!secret flag", // Stub
);
const extraKeys = (pool: ReadonlyArray<readonly [string, fc.Arbitrary<string>]>): fc.Arbitrary<string> =>
  fc
    .uniqueArray(fc.constantFrom(...pool), { maxLength: 3, selector: ([k]) => k })
    // `<<` and the integer key `2` are written plain; other keys are quoted.
    .chain((picked) => fc.tuple(...picked.map(([k, v]) => v.map((x) => `, ${k === "<<" || k === "2" ? k : j(k)}: ${x}`))))
    .map((parts) => parts.join(""));
const NEUTRAL_TRIGGER_KEYS = [
  ["id", fc.constant('"t1"')],
  ["alias", fc.constant('"x"')],
  ["variables", fc.constant('{"a": 1}')],
  ["note", fc.constant('"n"')],
] as const;
const UNKNOWN_TRIGGER_KEYS = [
  ["fro", fc.constant('"on"')],
  ["match", fc.constant('"any"')],
  ["<<", fc.constant('{"x": 1}')],
  ["2", fc.constant('"x"')],
] as const;
const stateTriggerExtras = extraKeys([
  ...NEUTRAL_TRIGGER_KEYS,
  ...UNKNOWN_TRIGGER_KEYS,
  ["attribute", fc.constant('"battery"')],
  ["not_from", fc.constant('"off"')],
  ["not_to", fc.constant('"on"')],
  ["options", fc.constant('{"entity_id": "light.a"}')],
  ["enabled", enabledValue],
]);
const numericTriggerExtras = extraKeys([
  ...NEUTRAL_TRIGGER_KEYS,
  ...UNKNOWN_TRIGGER_KEYS,
  ["from", fc.constant('"on"')],
  ["attribute", fc.constant('"battery"')],
  ["value_template", fc.constant('"{{ 1 }}"')],
  ["options", fc.constant('{"entity_id": "light.a"}')],
  ["enabled", enabledValue],
]);
const actionExtras = extraKeys([["enabled", enabledValue]]);
const matchValue = fc.constantFrom(
  '"all"', '"ALL"', '" all"', // spellings of all
  '"any"', '"ANY"', '"Any"', // spellings of any
  '"some"', '""', // other strings
  "1", "true", "null", "[\"all\"]", '{"a": 1}', // non-strings
  "!secret m", // Stub
);
const CONDITION_KEYS = [
  ["alias", fc.constant('"a"')],
  ["note", fc.constant('"n"')],
  ["enabled", enabledValue],
  ["foo", fc.constant("1")],
  ["id", fc.constant('"x"')],
  ["<<", fc.constant('{"x": 1}')],
] as const;
const stateConditionExtras = extraKeys([...CONDITION_KEYS, ["match", matchValue], ["value_template", fc.constant('"{{ 1 }}"')]]);
const numericConditionExtras = extraKeys([...CONDITION_KEYS, ["for", fc.constant("5")]]);
const compoundConditionExtras = extraKeys([...CONDITION_KEYS, ["entity_id", fc.constant('"light.a"')]]);

const trigger: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(fc.constantFrom("platform", "trigger"), entityIdValue, fc.option(stateValue, { nil: undefined }), fc.option(duration, { nil: undefined }), stateTriggerExtras)
    .map(([k, e, to, f, x]) => `{${j(k)}: "state", "entity_id": ${e}${to ? `, "to": ${to}` : ""}${f ? `, "for": ${f}` : ""}${x}}`),
  fc
    .tuple(fc.constantFrom("platform", "trigger"), entityIdValue, fc.option(num, { nil: undefined }), fc.option(num, { nil: undefined }), fc.option(duration, { nil: undefined }), numericTriggerExtras)
    .map(([k, e, a, b, f, x]) => `{${j(k)}: "numeric_state", "entity_id": ${e}${a ? `, "above": ${a}` : ""}${b ? `, "below": ${b}` : ""}${f ? `, "for": ${f}` : ""}${x}}`),
  fc.constantFrom("template", "time", "sun", "event", "zone", "mqtt", "webhook", "homeassistant", "weird_type").map(
    (t) => `{"platform": ${j(t)}, "value_template": "{{ true }}"}`,
  ),
  fc.constantFrom("{}", '{"platform": 5}', "!include trig.yaml", "!secret t", '"scalar"', "null"),
);

const leafCondition: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(entityIdValue, stateValue, stateConditionExtras)
    .map(([e, s, x]) => `{"condition": "state", "entity_id": ${e}, "state": ${s}${x}}`),
  fc
    .tuple(entityIdValue, fc.option(num, { nil: undefined }), fc.option(num, { nil: undefined }), numericConditionExtras)
    .map(([e, a, b, x]) => `{"condition": "numeric_state", "entity_id": ${e}${a ? `, "above": ${a}` : ""}${b ? `, "below": ${b}` : ""}${x}}`),
  fc
    .constantFrom("template", "time", "sun", "zone", "trigger", "choose", "if", "weird")
    .map((t) => `{"condition": ${j(t)}, "value_template": "{{ true }}"}`),
  fc.constantFrom("{}", '{"entity_id": "light.a"}', "!include c.yaml", "!secret c", '"{{ is_state(\'a.b\', \'on\') }}"', "5"),
);

const condition: fc.Arbitrary<string> = fc.letrec<{ cond: string }>((tie) => ({
  cond: fc.oneof(
    { weight: 3, arbitrary: leafCondition },
    {
      weight: 2,
      arbitrary: fc
        .tuple(fc.constantFrom("and", "or", "not"), fc.array(tie("cond"), { minLength: 0, maxLength: 3 }), compoundConditionExtras)
        .map(([k, cs, x]) => `{"condition": ${j(k)}, "conditions": [${cs.join(", ")}]${x}}`),
    },
  ),
})).cond;

const action: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(
      fc.constantFrom("service", "action"),
      fc.constantFrom(
        "light.turn_on",
        "light.turn_off",
        "light.toggle",
        "switch.turn_on",
        "input_boolean.turn_off",
        "lock.lock",
        "lock.unlock",
        "lock.open",
        "climate.set_temperature",
        "notify.mobile",
        "nodot",
        "homeassistant.turn_off",
      ),
      fc.oneof(
        entityIdValue.map((e) => `"entity_id": ${e}`),
        entityIdValue.map((e) => `"target": {"entity_id": ${e}}`),
        entityIdValue.map((e) => `"data": {"entity_id": ${e}}`),
        fc.constantFrom('"target": {"area_id": "kitchen"}', '"target": {"device_id": "abc"}', '"entity_id": "light.a", "target": {"area_id": "x"}', '"data": {"area_id": "x"}', ""),
      ),
      actionExtras,
    )
    .map(([k, s, t, x]) => `{${j(k)}: ${j(s)}${t ? `, ${t}` : ""}${x}}`),
  fc.tuple(duration, actionExtras).map(([d, x]) => `{"delay": ${d}${x}}`),
  fc.constantFrom(
    '{"choose": []}',
    '{"if": [], "then": []}',
    '{"repeat": {"count": 2, "sequence": []}}',
    '{"wait_for_trigger": []}',
    '{"wait_template": "{{ true }}"}',
    '{"event": "x"}',
    '{"scene": "scene.x"}',
    '{"stop": "done"}',
    '{"variables": {"a": 1}}',
    '{"parallel": []}',
    '{"sequence": []}',
    "{}",
    "!include a.yaml",
    "!secret a",
    '"scalar"',
  ),
);

const mode = fc.constantFrom("", ', "mode": "single"', ', "mode": "restart"', ', "mode": "queued"', ', "mode": "parallel"', ', "mode": "bogus"', ', "mode": !secret m');

const list = (a: fc.Arbitrary<string>, max: number) => fc.array(a, { minLength: 0, maxLength: max }).map((xs) => `[${xs.join(", ")}]`);

const sectionValue = (a: fc.Arbitrary<string>) =>
  fc.oneof({ weight: 8, arbitrary: list(a, 3) }, { weight: 1, arbitrary: a }, { weight: 1, arbitrary: fc.constantFrom("!include x.yaml", "!secret s") });

const idField = fc.oneof(
  fc.constant(""),
  fc.constantFrom('"a"', '"b"', '"a-2"', "1", "!secret id").map((v) => `, "id": ${v}`),
);

const automation: fc.Arbitrary<string> = fc.oneof(
  { weight: 9,
    arbitrary: fc
      .tuple(
        fc.constantFrom("trigger", "triggers"),
        sectionValue(trigger),
        fc.constantFrom("condition", "conditions"),
        sectionValue(condition),
        fc.constantFrom("action", "actions"),
        sectionValue(action),
        mode,
        idField,
      )
      .map(([tk, t, ck, c, ak, a, m, id]) => `{"alias": "x", ${j(tk)}: ${t}, ${j(ck)}: ${c}, ${j(ak)}: ${a}${m}${id}}`) },
  { weight: 1,
    arbitrary: fc.constantFrom(
      '{"alias": "bp", "use_blueprint": {"path": "a/b.yaml", "input": {}}}',
      '{"id": "a", "use_blueprint": {"path": "x.yaml"}}',
      "!include auto.yaml",
      "{}",
    ) },
);

const automationYaml: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: fc.array(automation, { minLength: 0, maxLength: 5 }).map((xs) => `[${xs.join(",\n")}]`) },
  { weight: 2, arbitrary: automation },
  { weight: 2, arbitrary: fc.array(automation, { minLength: 1, maxLength: 3 }).map((xs) => `{"automation": [${xs.join(", ")}]}`) },
);

describe("Property 4: coverage invariant", () => {
  it("holds for arbitrary strings", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: "binary" }), fc.string({ unit: "grapheme", maxLength: 200 })), (text) => {
        checkInvariant(parseAutomations(text));
      }),
      fcConfig,
    );
  });

  it("holds for YAML-ish fragments", () => {
    const fragment = fc.constantFrom("- ", "  ", "\n", ": ", "trigger:", "action:", "- platform: state\n", "mode: queued\n", "!secret x", "{{ x }}", "[", "]", "{", "}", "&a ", "*a", "- alias: a\n");
    fc.assert(
      fc.property(fc.array(fragment, { maxLength: 30 }).map((xs) => xs.join("")), (text) => {
        checkInvariant(parseAutomations(text));
      }),
      fcConfig,
    );
  });

  it("holds for generated automation YAML with Opaque-producing constructs", () => {
    fc.assert(
      fc.property(automationYaml, (text) => {
        checkInvariant(parseAutomations(text));
      }),
      fcConfig,
    );
  });
});
