/**
 * Segment seeds (D-8; Requirement 12.3).
 *
 * seed_0 is the budget seed itself, so "seed 42" means fast-check seed 42 for the first
 * Segment. Later Segments use the murmur3 32-bit finaliser of base + k * 0x9E3779B9,
 * as a signed 32-bit integer. Pure integer arithmetic: no clock, no randomness.
 */

export function segmentSeed(base: number, k: number): number {
  if (k === 0) return base;
  let h = (base + Math.imul(k, 0x9e3779b9)) | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h | 0;
}
