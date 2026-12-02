import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseAutomations } from "../../src/parse";
import { fcConfig } from "../helpers/fc";

// Feature: ingest-and-ir, Property 3: Parsing is deterministic
// **Validates: Requirements 6.4**

const entityId = fc
  .tuple(fc.constantFrom("sensor", "binary_sensor", "light", "switch", "input_boolean", "lock", "climate"), fc.stringMatching(/^[a-z][a-z0-9_]{0,10}$/))
  .map(([d, n]) => `${d}.${n}`);
const word = fc.stringMatching(/^[a-z][a-z0-9_]{0,8}$/);

// Spec trigger-unmodelled-keys (design Property 5): optional neutral, named and unknown keys
// and `enabled` values on modelled triggers; unknown keys and `match` values on conditions.
const enabledValue = fc.constantFrom<unknown>(true, "on", 1, false, "off", 0, "{{ x }}", null);
const triggerExtraKeys = {
  id: word,
  alias: word,
  variables: fc.constant({ a: 1 }),
  note: word,
  attribute: word,
  not_from: word,
  not_to: word,
  options: fc.constant({ entity_id: "light.a" }),
  value_template: fc.constant("{{ 1 }}"),
  fro: word,
  enabled: enabledValue,
};
const conditionExtraKeys = { foo: fc.constant(1), id: word, alias: word, note: word, enabled: enabledValue };
const matchValue = fc.constantFrom<unknown>("all", "ANY", " all", "x", 1, null, ["all"]);

const trigger = fc.oneof(
  fc.record(
    { trigger: fc.constant("state"), entity_id: fc.oneof(entityId, fc.array(entityId, { maxLength: 3 })), to: word, for: fc.constantFrom("00:05:00", 30, "{{ x }}", "abc", { minutes: 2 }, -1), ...triggerExtraKeys },
    { requiredKeys: ["trigger", "entity_id", "to", "for"] },
  ),
  fc.record(
    { platform: fc.constant("numeric_state"), entity_id: entityId, above: fc.integer({ min: -50, max: 50 }), below: fc.oneof(fc.integer(), fc.constant("x")), ...triggerExtraKeys },
    { requiredKeys: ["platform", "entity_id", "above", "below"] },
  ),
  fc.record({ trigger: fc.constant("template"), value_template: fc.constant("{{ true }}") }),
);
const condition = fc.oneof(
  fc.record(
    { condition: fc.constant("state"), entity_id: fc.oneof(entityId, fc.array(entityId, { maxLength: 3 })), state: word, ...conditionExtraKeys, match: matchValue },
    { requiredKeys: ["condition", "entity_id", "state"] },
  ),
  fc.record(
    { condition: fc.constant("numeric_state"), entity_id: entityId, above: fc.integer(), ...conditionExtraKeys },
    { requiredKeys: ["condition", "entity_id", "above"] },
  ),
  fc.record(
    { condition: fc.constant("not"), conditions: fc.array(fc.record({ condition: fc.constant("state"), entity_id: entityId, state: word, match: matchValue }, { requiredKeys: ["condition", "entity_id", "state"] }), { maxLength: 2 }), ...conditionExtraKeys },
    { requiredKeys: ["condition", "conditions"] },
  ),
  fc.record({ condition: fc.constantFrom("time", "template", "bogus") }),
);
const action = fc.oneof(
  fc.record({ service: fc.constantFrom("light.turn_on", "switch.turn_off", "lock.lock", "climate.set", "bad"), target: fc.record({ entity_id: fc.oneof(entityId, fc.array(entityId, { maxLength: 3 })) }) }),
  fc.record({ action: fc.constant("light.turn_off"), entity_id: entityId }),
  fc.record({ delay: fc.constantFrom("00:00:10", 5, "{{ d }}", -3, "5") }),
  fc.record({ choose: fc.constant([]) }),
);
const automation = fc.record(
  {
    id: fc.oneof(word, fc.integer({ min: 0, max: 3 })),
    alias: word,
    mode: fc.constantFrom("single", "restart", "queued", "parallel", "weird"),
    triggers: fc.array(trigger, { maxLength: 3 }),
    conditions: fc.array(condition, { maxLength: 3 }),
    actions: fc.array(action, { maxLength: 3 }),
  },
  { requiredKeys: ["triggers"] },
);

const toYaml = (v: unknown): string => JSON.stringify(v);
const tagged = fc.constantFrom("- !secret x\n", "a: !include f.yaml\n", "automation: !include_dir_list d\n", "- id: !input z\n  actions: !secret q\n", "- !foo bar\n");

const yamlInput = fc.oneof(
  fc.array(automation, { maxLength: 4 }).map(toYaml),
  automation.map(toYaml),
  fc.array(automation, { maxLength: 3 }).map((a) => toYaml({ automation: a })),
  tagged,
  fc.string({ unit: "binary" }),
);

const inputs = fc.oneof(fc.string(), fc.string({ unit: "grapheme" }), yamlInput);

describe("Property 3: parsing is deterministic", () => {
  it("two calls on the same text return deeply equal IR", () => {
    fc.assert(
      fc.property(inputs, (text) => {
        expect(parseAutomations(text)).toStrictEqual(parseAutomations(text));
      }),
      fcConfig,
    );
  });
});
