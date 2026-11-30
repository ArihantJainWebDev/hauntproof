import { describe, expect, it } from "vitest";
import { seededChoice } from "../../src/sim/seededChoice";

// R-24 is a design decision, not a Home Assistant claim: an opaque condition is resolved
// by a keyed seeded choice so it is an over-approximation that still replays exactly.

const SEEDS = [0, 1, 42, 0x7fffffff, -1, 123_456_789];
const KEYS = ["automation.hall_light#0", "automation.lux_off#2.0", "a#1.1.0", ""];

function sequence(seed: number, key: string, count: number): boolean[] {
  const out: boolean[] = [];
  for (let occ = 0; occ < count; occ += 1) out.push(seededChoice(seed, key, occ));
  return out;
}

describe("seededChoice", () => {
  it("R-24: same (seed, key, occurrence) always gives the same choice", () => {
    for (const seed of SEEDS) {
      for (const key of KEYS) {
        for (let occ = 0; occ < 32; occ += 1) {
          const first = seededChoice(seed, key, occ);
          expect(seededChoice(seed, key, occ), `seed=${seed} key=${key} occ=${occ}`).toBe(first);
        }
      }
    }
  });

  it("R-24: a key's choices do not depend on draws for other keys", () => {
    const seed = 42;
    const key = "automation.hall_light#0";
    const alone = sequence(seed, key, 64);

    // Interleave draws for unrelated keys between every draw for `key`.
    const interleaved: boolean[] = [];
    for (let occ = 0; occ < 64; occ += 1) {
      seededChoice(seed, "automation.lux_off#2.0", occ);
      seededChoice(seed, `automation.other_${occ}#1`, occ * 7);
      interleaved.push(seededChoice(seed, key, occ));
    }

    expect(interleaved, `seed=${seed}`).toEqual(alone);
  });

  it("R-24: changing the occurrence can change the choice", () => {
    for (const seed of SEEDS) {
      for (const key of KEYS) {
        const seq = sequence(seed, key, 64);
        const changes = seq.slice(1).filter((v, i) => v !== seq[i]).length;
        expect(changes, `seed=${seed} key=${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("R-24: both true and false occur over a range of occurrences", () => {
    for (const seed of SEEDS) {
      for (const key of KEYS) {
        const seq = sequence(seed, key, 256);
        const trues = seq.filter((v) => v).length;
        expect(trues, `seed=${seed} key=${key}`).toBeGreaterThan(0);
        expect(256 - trues, `seed=${seed} key=${key}`).toBeGreaterThan(0);
      }
    }
  });
});
