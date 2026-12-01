/**
 * `erase(ir)` for the zero-durations bugfix spec (`.kiro/specs/zero-durations`, design glossary).
 *
 * Removes every `delay` action with duration 0 and deletes the `for` key from every `state` or
 * `numeric_state` trigger whose `for` is 0. Nothing else changes. Design Property 1: the result
 * for an IR equals the result for `erase(ir)`.
 *
 * Shared by `bugfix-zero-durations.test.ts` and `bugfix-zero-durations.property.test.ts`.
 */

import type { IR, Trigger } from "../../../src/types";

export function erase(input: IR): IR {
  const eraseTrigger = (t: Trigger): Trigger => {
    if ((t.kind === "state" || t.kind === "numeric_state") && t.for === 0) {
      const { for: _zero, ...rest } = t;
      return rest;
    }
    return t;
  };
  return {
    ...input,
    automations: input.automations.map((a) => ({
      ...a,
      triggers: a.triggers.map(eraseTrigger),
      actions: a.actions.filter((x) => !(x.kind === "delay" && x.duration === 0)),
    })),
  };
}
