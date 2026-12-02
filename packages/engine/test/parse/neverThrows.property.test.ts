import fc from "fast-check";
import { describe, it } from "vitest";
import { parseAutomations } from "../../src/parse";
import { INTERNAL_ERROR_PREFIX } from "../../src/parse/diagnostics";
import { fcConfig } from "../helpers/fc";

// Feature: ingest-and-ir, Property 2: Parser never throws, never hits an internal error, and every diagnostic has a message
// **Validates: Requirements 6.1, 6.2, 6.3**

function check(text: string): void {
  const ir = parseAutomations(text); // must not throw
  if (typeof ir !== "object" || ir === null) throw new Error("no IR returned");
  for (const d of ir.diagnostics) {
    if (typeof d.message !== "string" || d.message.length === 0) {
      throw new Error(`empty diagnostic message: ${JSON.stringify(d)}`);
    }
    if (d.message.startsWith(INTERNAL_ERROR_PREFIX) || d.message.includes(INTERNAL_ERROR_PREFIX)) {
      throw new Error(`internal error diagnostic: ${d.message}`);
    }
  }
}

const YAML_TOKENS = [
  "- ", "-", ":", ": ", "? ", "[", "]", "{", "}", ",", "\n", "\n  ", "\n    ", "\t", "#", " # c", "&a ", "*a", "*a ",
  "!secret ", "!include ", "!input ", "!env_var ", "!include_dir_list ", "!foo ", "!!str ", "!!map ", "|", ">", "|-",
  "'", "\"", "---", "...", "<<: ", "%YAML 1.2\n", "null", "~", "true", "off", "1e3", "0x1F", "-.inf", ".nan",
  "automation:", "trigger:", "triggers:", "condition:", "conditions:", "action:", "actions:", "platform: state",
  "trigger: state", "service: light.turn_on", "action: light.turn_on", "entity_id: ", "entity_id: light.a",
  "entity_id: all", "entity_id: none", "to: 'on'", "from: 'off'", "for: ", "for: '00:00:05'", "delay: ", "above: 5",
  "below: x", "alias: ", "mode: queued", "mode: restart", "id: ", "use_blueprint:", "{{ x }}", "{% if %}",
  "light.kitchen", "sensor.temp", "area_id: ", "device_id: ", "target:", "data:", "choose:", "if:", "and", "or", "not",
  // Spec trigger-unmodelled-keys (design Property 5).
  "enabled: ", "attribute: ", "not_from: ", "options: ", "value_template: ", "match: ",
];

const yamlish = fc
  .array(fc.oneof(fc.constantFrom(...YAML_TOKENS), fc.string({ maxLength: 8 })), { maxLength: 40 })
  .map((parts) => parts.join(""));

const ent = fc.constantFrom("light.a", "switch.b", "sensor.t", "lock.front", "climate.x", "input_boolean.z", "bogus", "");
const scalar = fc.oneof(
  fc.constantFrom("'on'", "'off'", "5", "-3", "'00:00:05'", "'{{ x }}'", "!secret s", "!include f", "null", "[]", "{}", "all", "none"),
  fc.string({ maxLength: 6 }).map((s) => JSON.stringify(s)),
);
const entityValue = fc.oneof(
  ent,
  fc.array(ent, { maxLength: 3 }).map((l) => `[${l.map((e) => JSON.stringify(e)).join(", ")}]`),
  scalar,
);
const key = (legacy: boolean, a: string, b: string) => (legacy ? a : b);

const triggerYaml = (legacy: boolean) =>
  fc.oneof(
    fc
      .record({ e: entityValue, to: scalar, f: scalar, fr: fc.option(scalar, { nil: undefined }) })
      .map(
        (r) =>
          `{ ${key(legacy, "platform", "trigger")}: state, entity_id: ${r.e}, to: ${r.to}, from: ${r.f}${r.fr ? `, for: ${r.fr}` : ""} }`,
      ),
    fc
      .record({ e: entityValue, a: scalar, b: scalar })
      .map((r) => `{ ${key(legacy, "platform", "trigger")}: numeric_state, entity_id: ${r.e}, above: ${r.a}, below: ${r.b} }`),
    scalar.map((t) => `{ ${key(legacy, "platform", "trigger")}: ${t} }`),
  );

const conditionYaml: fc.Arbitrary<string> = fc.letrec((tie) => ({
  leaf: fc.oneof(
    fc.record({ e: entityValue, s: scalar }).map((r) => `{ condition: state, entity_id: ${r.e}, state: ${r.s} }`),
    fc.record({ e: entityValue, a: scalar }).map((r) => `{ condition: numeric_state, entity_id: ${r.e}, above: ${r.a} }`),
    scalar.map((t) => `{ condition: ${t} }`),
  ),
  node: fc.oneof(
    { depthSize: "small" },
    tie("leaf"),
    fc.tuple(fc.constantFrom("and", "or", "not"), fc.array(tie("node"), { maxLength: 3 })).map(
      ([k, kids]) => `{ condition: ${k}, conditions: [${kids.join(", ")}] }`,
    ),
  ),
})).node as fc.Arbitrary<string>;

const actionYaml = (legacy: boolean) =>
  fc.oneof(
    fc
      .record({
        s: fc.constantFrom("light.turn_on", "switch.turn_off", "input_boolean.toggle", "lock.lock", "lock.open", "climate.set", "nodot"),
        e: entityValue,
        extra: fc.constantFrom("", ", target: { area_id: a }", ", data: { entity_id: light.q }"),
      })
      .map((r) => `{ ${key(legacy, "service", "action")}: ${r.s}, entity_id: ${r.e}${r.extra} }`),
    scalar.map((d) => `{ delay: ${d} }`),
    fc.constantFrom("{ choose: [] }", "{ repeat: {} }", "{ wait_template: x }", "{ event: e }", "{ }"),
  );

const automationYaml = fc
  .record({
    legacy: fc.boolean(),
    id: fc.option(fc.constantFrom("a", "a", "b", "7", "!secret x"), { nil: undefined }),
    alias: fc.option(fc.constantFrom("x", "!secret y"), { nil: undefined }),
    mode: fc.option(fc.constantFrom("single", "restart", "queued", "parallel", "bogus", "!input m"), { nil: undefined }),
    seed: fc.integer(),
  })
  .chain((r) =>
    fc
      .tuple(
        fc.array(triggerYaml(r.legacy), { maxLength: 3 }),
        fc.array(conditionYaml, { maxLength: 3 }),
        fc.array(actionYaml(r.legacy), { maxLength: 3 }),
        fc.constantFrom("list", "scalar", "stub"),
      )
      .map(([t, c, a, form]) => {
        const lst = (xs: string[]) => (form === "stub" ? "!include x.yaml" : form === "scalar" ? "foo" : `[${xs.join(", ")}]`);
        const parts = [
          `${key(r.legacy, "trigger", "triggers")}: ${lst(t)}`,
          `${key(r.legacy, "condition", "conditions")}: ${lst(c)}`,
          `${key(r.legacy, "action", "actions")}: ${lst(a)}`,
        ];
        if (r.id) parts.push(`id: ${r.id}`);
        if (r.alias) parts.push(`alias: ${r.alias}`);
        if (r.mode) parts.push(`mode: ${r.mode}`);
        return `- ${parts.join("\n  ")}`;
      }),
  );

const automationDoc = fc
  .tuple(fc.array(automationYaml, { minLength: 1, maxLength: 4 }), fc.constantFrom("list", "key"))
  .map(([items, form]) => (form === "list" ? items.join("\n") : `automation:\n${items.map((i) => i.replace(/^/gm, "  ")).join("\n")}`));

// Automation YAML with random character damage, to hit error paths.
const damagedDoc = fc
  .tuple(automationDoc, fc.nat(400), fc.string({ maxLength: 4 }))
  .map(([doc, at, junk]) => doc.slice(0, at) + junk + doc.slice(at + 1));

describe("Property 2: parseAutomations never throws or reports an internal error", () => {
  it("holds for arbitrary strings", () => {
    fc.assert(fc.property(fc.string({ maxLength: 300 }), check), fcConfig);
  });
  it("holds for arbitrary unicode strings", () => {
    fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 200 }), check), fcConfig);
  });
  it("holds for YAML-ish fragments", () => {
    fc.assert(fc.property(yamlish, check), fcConfig);
  });
  it("holds for generated automation-like YAML", () => {
    fc.assert(fc.property(automationDoc, check), fcConfig);
  });
  it("holds for damaged automation-like YAML", () => {
    fc.assert(fc.property(damagedDoc, check), fcConfig);
  });
});
