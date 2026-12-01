/**
 * State fold for the forward pass (design D-1).
 *
 * `states` is a null-prototype record, so an entity id such as `__proto__` is stored
 * as data. Ambient levels are kept per layout area index. `copy()` is a snapshot the
 * pass takes when the clock moves to a later instant ("strictly before T").
 */

import type { AmbientLevel } from "../types";

export interface StateFold {
  /** Current state of every entity, after the steps applied so far. */
  readonly states: Readonly<Record<string, string>>;
  get(entityId: string): string | undefined;
  level(areaIndex: number): AmbientLevel | undefined;
  apply(effect: { entityId: string; new: string }): void;
  setLevel(areaIndex: number, level: AmbientLevel): void;
  copy(): StateFold;
}

const hasOwn = Object.prototype.hasOwnProperty;

function nullRecord(from: Readonly<Record<string, string>>): Record<string, string> {
  const out = Object.create(null) as Record<string, string>;
  for (const k of Object.keys(from)) out[k] = from[k]!;
  return out;
}

function make(states: Record<string, string>, levels: Array<AmbientLevel | undefined>): StateFold {
  return {
    states,
    get: (entityId) => (hasOwn.call(states, entityId) ? states[entityId] : undefined),
    level: (areaIndex) => levels[areaIndex],
    apply: (effect) => {
      states[effect.entityId] = effect.new;
    },
    setLevel: (areaIndex, level) => {
      levels[areaIndex] = level;
    },
    copy: () => make(nullRecord(states), levels.slice()),
  };
}

export function createStateFold(initial: Readonly<Record<string, string>>, areaCount: number): StateFold {
  return make(nullRecord(initial), new Array<AmbientLevel | undefined>(areaCount).fill(undefined));
}
