// Property test for Hauntproof_Runner determinism (task 6.3).
// Feature: ha-agreement, Property 8: Hauntproof_Runner determinism
// **Validates: Requirements 12.5**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runHauntproof } from "../src/runner";
import { stableStringify } from "../src/runRecord.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";
import { buildSimParams } from "../src/simParams";
import { scenarioVariantArb } from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

const NAME = "Feature: ha-agreement, Property 8: Hauntproof_Runner determinism";

/** buildSimParams then runHauntproof, the whole result serialised with stableStringify. */
function runOnce(def: ScenarioDefinition): string {
  const params = buildSimParams(def);
  if (!params.ok) throw new Error(`buildSimParams(${def.json.id}) failed: ${JSON.stringify(params.error)}`);
  return stableStringify(runHauntproof(params.hp));
}

describe("Hauntproof_Runner: determinism", () => {
  it(NAME, () => {
    logSeed(NAME);
    fc.assert(
      fc.property(scenarioVariantArb, (def) => {
        const first = runOnce(def);
        const second = runOnce(def);
        expect(second).toBe(first);
      }),
      fcConfig,
    );
  });
});
