import type { Automation, Coverage, CoverageItem } from "../types";
import type { ParseCtx } from "./context";
import { countConditionConstructs } from "./conditions";

/**
 * Req 11: the number of Constructs, as the user wrote them, in one automation.
 * Triggers and actions count one each (an Opaque node is one Construct, Req 11.8).
 * Conditions count through `countConditionConstructs`, which counts nested children of a
 * written and/or/not and does not count a generated list-form `and` (Req 11.7).
 * The mode is always one Construct (Req 11.9).
 */
export function countAutomationConstructs(automation: Automation, ctx: ParseCtx): number {
  const conditions = automation.conditions.reduce((n, c) => n + countConditionConstructs(c, ctx), 0);
  return automation.triggers.length + conditions + automation.actions.length + 1;
}

/**
 * Builds `Coverage` for the automations of the returned IR (Req 11.2: a rejected
 * automation is not in `automations`, so it adds nothing to `total`).
 *
 * `unsupported` holds one CoverageItem per Opaque node and one per approximated mode
 * (queued/parallel), recorded by the mappers and by automation assembly. A supported
 * mode needs no item, so `supported = total - unsupported.length` (Req 11.3). No clamping:
 * a caller that records more items than Constructs is a bug that Property 4 should expose.
 * `ctx` supplies the generated-`and` marker the conditions were mapped with (Req 11.7).
 */
export function computeCoverage(
  automations: readonly Automation[],
  unsupported: readonly CoverageItem[],
  ctx: ParseCtx,
): Coverage {
  const total = automations.reduce((n, a) => n + countAutomationConstructs(a, ctx), 0);
  return {
    supported: total - unsupported.length,
    total,
    unsupported: [...unsupported],
  };
}
