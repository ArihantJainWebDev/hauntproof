import type { GhostClass, Violation } from "../types";

/**
 * Ghost classification of a Violation (Req 18.2).
 *
 * - `Stability` monitor and the built-in `"oscillation"` monitor → `poltergeist`
 * - `Invariant` monitor → `phantom`
 * - `Response` monitor → `unmet_response`
 * - `"runaway_loop"` → `runaway`
 */
export function ghostClassOf(v: Violation): GhostClass {
  const monitor = v.monitor;
  if (monitor === "oscillation") return "poltergeist";
  if (monitor === "runaway_loop") return "runaway";
  switch (monitor.kind) {
    case "Stability":
      return "poltergeist";
    case "Invariant":
      return "phantom";
    case "Response":
      return "unmet_response";
    default: {
      const unreachable: never = monitor;
      return unreachable;
    }
  }
}
