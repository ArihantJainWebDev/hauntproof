/**
 * Keyed, counter-based seeded boolean choice (R-24, design decision, not an HA claim).
 *
 * Used for opaque conditions. The result depends only on (seed, key, occurrence), so
 * removing an unrelated command while shrinking does not shift later draws. Occurrence
 * counters are per key and are owned by the simulator, not by this module.
 *
 * Pure and stateless: no global state, no `Math.random()`, no `Date.now()`.
 */

const FNV_OFFSET_BASIS_32 = 0x811c9dc5;
const FNV_PRIME_32 = 0x01000193;
const GOLDEN_RATIO_32 = 0x9e3779b9;

/** 32-bit FNV-1a over the UTF-16 code units of `s`. Returns an unsigned 32-bit integer. */
function fnv1a32(s: string): number {
  let h = FNV_OFFSET_BASIS_32;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME_32);
  }
  return h >>> 0;
}

/** murmur3 `fmix32` finaliser. Returns an unsigned 32-bit integer. */
function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Stateless keyed choice. The result depends only on (seed, key, occurrence),
 * so removing an unrelated command while shrinking does not shift later draws.
 *
 * Preconditions: `seed` and `occurrence` are finite integers.
 * Postconditions: the same arguments always give the same boolean.
 */
export function seededChoice(seed: number, key: string, occurrence: number): boolean {
  let h = fnv1a32(key) ^ (seed >>> 0);
  h = mix32(h ^ Math.imul(occurrence + 1, GOLDEN_RATIO_32));
  return (h & 1) === 1;
}
