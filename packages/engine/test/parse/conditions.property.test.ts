import fc from "fast-check";
import { LineCounter, isMap, parseDocument } from "yaml";
import { describe, it } from "vitest";
import { createCtx } from "../../src/parse/context";
import { countConditionConstructs, mapCondition } from "../../src/parse/conditions";
import type { Condition } from "../../src/types";
import { fcConfig } from "../helpers/fc";

// Feature: ingest-and-ir, Property 6: List-form entity_id expansion preserves coverage and semantics
// **Validates: Requirements 8.14, 9.10, 11.7**

const entityId = fc
  .tuple(fc.constantFrom("sensor", "binary_sensor", "light", "switch", "input_boolean"), fc.stringMatching(/^[a-z][a-z0-9_]{0,10}$/))
  .map(([d, n]) => `${d}.${n}`);
const entityIds = fc.uniqueArray(entityId, { minLength: 1, maxLength: 8 });

const stateValues = fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9_]{0,8}$/), { minLength: 1, maxLength: 3 });
const limit = fc.integer({ min: -1000, max: 1000 });

const stateCase = fc
  .tuple(entityIds, stateValues)
  .map(([ids, state]) => ({ yaml: { condition: "state", entity_id: ids, state }, ids, expect: { state } as Record<string, unknown> }));

const numericCase = fc
  .tuple(entityIds, fc.option(limit, { nil: undefined }), fc.option(limit, { nil: undefined }))
  .filter(([, above, below]) => above !== undefined || below !== undefined)
  .map(([ids, above, below]) => {
    const limits: Record<string, number> = {};
    if (above !== undefined) limits.above = above;
    if (below !== undefined) limits.below = below;
    return { yaml: { condition: "numeric_state", entity_id: ids, ...limits }, ids, expect: limits as Record<string, unknown> };
  });

const anyCase = fc.oneof(stateCase, numericCase);

/** JSON is valid YAML, so the generated condition is rendered as a flow mapping. */
function map(yamlValue: unknown, ctx = createCtx()): { condition: Condition; ctx: ReturnType<typeof createCtx> } {
  const lineCounter = new LineCounter();
  const doc = parseDocument(JSON.stringify(yamlValue), { lineCounter });
  if (!isMap(doc.contents)) throw new Error("generated YAML is not a mapping");
  return { condition: mapCondition(doc.contents, ctx, "a1", { lineCounter, doc }, [0, "conditions", 0]), ctx };
}

function stripRange(c: Condition): Record<string, unknown> {
  const { range: _range, ...rest } = c as Condition & { range?: unknown };
  return rest;
}

describe("Property 6: list-form entity_id expansion", () => {
  it("N=1 gives a plain condition, N>1 gives an and of single-entity conditions, always one Construct", () => {
    fc.assert(
      fc.property(anyCase, ({ yaml, ids, expect }) => {
        const { condition, ctx } = map(yaml);
        const type = (yaml as { condition: string }).condition;

        if (ids.length === 1) {
          if (condition.kind !== type) throw new Error(`N=1 must be a plain ${type}, got ${condition.kind}`);
          const c = stripRange(condition);
          if (c.entityId !== ids[0]) throw new Error(`wrong entityId: ${JSON.stringify(c)}`);
          for (const [k, v] of Object.entries(expect)) {
            if (JSON.stringify(c[k]) !== JSON.stringify(v)) throw new Error(`field ${k} differs: ${JSON.stringify(c)}`);
          }
        } else {
          if (condition.kind !== "and") throw new Error(`N=${ids.length} must be an and, got ${condition.kind}`);
          if (condition.conditions.length !== ids.length) throw new Error("wrong number of children");
          condition.conditions.forEach((child, i) => {
            if (child.kind !== type) throw new Error(`child ${i} must be ${type}, got ${child.kind}`);
            const c = stripRange(child);
            if (c.entityId !== ids[i]) throw new Error(`child ${i} entityId ${String(c.entityId)} != ${ids[i]}`);
            for (const [k, v] of Object.entries(expect)) {
              if (JSON.stringify(c[k]) !== JSON.stringify(v)) throw new Error(`child ${i} field ${k} differs`);
            }
            const keys = Object.keys(c).sort().join(",");
            const wanted = ["entityId", "kind", ...Object.keys(expect)].sort().join(",");
            if (keys !== wanted) throw new Error(`child ${i} has unexpected fields: ${keys}`);
          });
        }

        // Req 11.7: exactly one Construct, and no CoverageItem for a supported condition.
        const n = countConditionConstructs(condition, ctx);
        if (n !== 1) throw new Error(`expected exactly 1 Construct, got ${n}`);
        if (ctx.unsupported.length !== 0) throw new Error("supported condition must not add a CoverageItem");
        if (ctx.diagnostics.some((d) => d.severity === "error")) throw new Error("unexpected error diagnostic");
      }),
      fcConfig,
    );
  });

  it("a list-form condition nested in a written and counts once, so the parent counts 2", () => {
    fc.assert(
      fc.property(anyCase, anyCase, ({ yaml: a }, { yaml: b }) => {
        const { condition, ctx } = map({ condition: "and", conditions: [a, b] });
        const n = countConditionConstructs(condition, ctx);
        if (n !== 3) throw new Error(`written and + two list-form children must be 3 Constructs, got ${n}`);
      }),
      fcConfig,
    );
  });
});
