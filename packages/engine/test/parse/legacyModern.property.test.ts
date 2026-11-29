import fc from "fast-check";
import { stringify } from "yaml";
import { describe, expect, it } from "vitest";
import { parseAutomations } from "../../src/parse";
import { fcConfig } from "../helpers/fc";

// Feature: ingest-and-ir, Property 1: Legacy and modern syntax parse identically
// **Validates: Requirements 7.6, 7.7, 7.8, 7.10**
//
// What is compared: the whole IR (automations, coverage and diagnostics) of the
// Legacy_Syntax rendering against the Modern_Syntax rendering, after removing every
// `range` field recursively (Req 7.6: "identical IR ... compared after removing range fields").

const name = fc.stringMatching(/^[a-z][a-z0-9_]{0,8}$/);
const sensingEntity = fc
  .tuple(fc.constantFrom("sensor", "binary_sensor", "input_number", "person", "group", "light", "switch", "input_boolean"), name)
  .map(([d, n]) => `${d}.${n}`);
const entityList = fc.uniqueArray(sensingEntity, { minLength: 1, maxLength: 4 });
/** Either a bare string (single entity) or a list, both with the same entities in both renderings. */
const entityRef = entityList.chain((ids) =>
  ids.length === 1 ? fc.constantFrom<string | string[]>(ids[0], ids) : fc.constant<string | string[]>(ids),
);

const stateValue = name;
const stateList = fc.uniqueArray(stateValue, { minLength: 1, maxLength: 3 });
const num = fc.integer({ min: -1000, max: 1000 });
const duration = fc.oneof(
  fc.integer({ min: 0, max: 3600 }),
  fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 0, max: 59 })).map(
    ([h, m, s]) => [h, m, s].map((x) => String(x).padStart(2, "0")).join(":"),
  ),
  fc.record({ seconds: fc.integer({ min: 0, max: 600 }) }),
);

/** Abstract (syntax-neutral) shapes, rendered later into both syntaxes. */
interface TriggerSpec {
  type: "state" | "numeric_state";
  body: Record<string, unknown>;
}
type CondSpec = Record<string, unknown>;
interface ActionSpec {
  service?: string;
  entity?: string | string[];
  nestedTarget?: boolean;
  delay?: unknown;
}
interface AutoSpec {
  id: string;
  alias?: string;
  mode?: "single" | "restart";
  triggers: TriggerSpec[];
  conditions: CondSpec[];
  actions: ActionSpec[];
}

const stateTrigger: fc.Arbitrary<TriggerSpec> = fc
  .record(
    {
      entity_id: entityRef,
      from: fc.oneof(stateValue, stateList),
      to: fc.oneof(stateValue, stateList),
      for: duration,
    },
    { requiredKeys: ["entity_id"] },
  )
  .map((body) => ({ type: "state" as const, body }));

const numericTrigger: fc.Arbitrary<TriggerSpec> = fc
  .record({ entity_id: entityRef, above: num, below: num, for: duration }, { requiredKeys: ["entity_id"] })
  .map((body) => ({ type: "numeric_state" as const, body }));

const trigger = fc.oneof(stateTrigger, numericTrigger);

const stateCond: fc.Arbitrary<CondSpec> = fc
  .tuple(entityRef, fc.oneof(stateValue, stateList))
  .map(([entity_id, state]) => ({ condition: "state", entity_id, state }));

const numericCond: fc.Arbitrary<CondSpec> = fc
  .tuple(entityRef, fc.option(num, { nil: undefined }), fc.option(num, { nil: undefined }))
  .filter(([, a, b]) => a !== undefined || b !== undefined)
  .map(([entity_id, above, below]) => {
    const c: CondSpec = { condition: "numeric_state", entity_id };
    if (above !== undefined) c.above = above;
    if (below !== undefined) c.below = below;
    return c;
  });

const condition: fc.Arbitrary<CondSpec> = fc.letrec<{ cond: CondSpec }>((tie) => ({
  cond: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    stateCond,
    numericCond,
    fc.record({ condition: fc.constantFrom("and", "or", "not"), conditions: fc.array(tie("cond"), { minLength: 1, maxLength: 3 }) }),
  ),
})).cond;

const serviceFor = fc.oneof(
  fc.tuple(fc.constantFrom("light", "switch", "input_boolean"), fc.constantFrom("turn_on", "turn_off", "toggle")).map(([d, s]) => ({
    service: `${d}.${s}`,
    domain: d,
  })),
  fc.constantFrom("lock.lock", "lock.unlock").map((service) => ({ service, domain: "lock" })),
);

const serviceAction: fc.Arbitrary<ActionSpec> = fc
  .tuple(serviceFor, uniqueNames(), fc.boolean())
  .map(([{ service, domain }, names, nestedTarget]) => ({
    service,
    entity: names.length === 1 && nestedTarget ? `${domain}.${names[0]}` : names.map((n) => `${domain}.${n}`),
    nestedTarget,
  }));

function uniqueNames() {
  return fc.uniqueArray(name, { minLength: 1, maxLength: 3 });
}

const delayAction: fc.Arbitrary<ActionSpec> = duration.map((delay) => ({ delay }));
const action = fc.oneof(serviceAction, delayAction);

const automation: fc.Arbitrary<AutoSpec> = fc.record(
  {
    id: name,
    alias: name,
    mode: fc.constantFrom<"single" | "restart">("single", "restart"),
    triggers: fc.array(trigger, { minLength: 1, maxLength: 3 }),
    conditions: fc.array(condition, { maxLength: 3 }),
    actions: fc.array(action, { minLength: 1, maxLength: 4 }),
  },
  { requiredKeys: ["id", "triggers", "conditions", "actions"] },
);

const automations = fc.array(automation, { minLength: 1, maxLength: 4 });

function renderAction(a: ActionSpec, modern: boolean): Record<string, unknown> {
  if (a.delay !== undefined) return { delay: a.delay };
  const serviceKey = modern ? "action" : "service";
  return a.nestedTarget
    ? { [serviceKey]: a.service, target: { entity_id: a.entity } }
    : { [serviceKey]: a.service, entity_id: a.entity };
}

function render(specs: AutoSpec[], modern: boolean): string {
  const list = specs.map((s, i) => {
    // Distinct ids so the de-duplication pass does not rename anything.
    const out: Record<string, unknown> = { id: `${s.id}-${i}` };
    if (s.alias !== undefined) out.alias = s.alias;
    if (s.mode !== undefined) out.mode = s.mode;
    out[modern ? "triggers" : "trigger"] = s.triggers.map((t) => ({ [modern ? "trigger" : "platform"]: t.type, ...t.body }));
    if (s.conditions.length > 0) out[modern ? "conditions" : "condition"] = s.conditions;
    out[modern ? "actions" : "action"] = s.actions.map((a) => renderAction(a, modern));
    return out;
  });
  return stringify(list);
}

/** Remove every `range` property, recursively. */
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

describe("Property 1: legacy and modern syntax parse identically", () => {
  it("parses the Legacy_Syntax and Modern_Syntax renderings to the same IR (ranges removed)", () => {
    fc.assert(
      fc.property(automations, (specs) => {
        const legacyText = render(specs, false);
        const modernText = render(specs, true);
        const legacy = parseAutomations(legacyText);
        const modern = parseAutomations(modernText);

        // Guard against a vacuous pass: both renderings must parse to the generated automations.
        expect(legacy.automations).toHaveLength(specs.length);
        expect(legacy.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

        expect(stripRanges(legacy.automations)).toEqual(stripRanges(modern.automations));
        expect(stripRanges(legacy.coverage)).toEqual(stripRanges(modern.coverage));
        expect(stripRanges(legacy.diagnostics)).toEqual(stripRanges(modern.diagnostics));
      }),
      fcConfig,
    );
  });
});
