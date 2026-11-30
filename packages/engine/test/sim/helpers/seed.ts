/**
 * Simulator seed in assertion messages.
 * Source: .kiro/specs/temporal-simulator/tasks.md, task 8.1, and the rule that each
 * property test puts the seed passed to `createSimulator` in its failure message.
 *
 * fast-check prints its own seed and path on failure. The simulator seed is a
 * separate value drawn inside the property, so both are needed to replay a failure.
 */

import fc from "fast-check";

/** Simulator seeds: non-negative 32-bit integers. */
export const simSeedArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: 0x7fff_ffff });

/**
 * Formats the simulator seed for an assertion message, for example
 * `expect(made.ok, simSeedMessage(seed, "createSimulator")).toBe(true)`.
 */
export function simSeedMessage(seed: number, context?: string): string {
  const base = `simulator seed ${seed} (replay with this seed plus fast-check's seed and path)`;
  return context === undefined || context === "" ? base : `${base}: ${context}`;
}
