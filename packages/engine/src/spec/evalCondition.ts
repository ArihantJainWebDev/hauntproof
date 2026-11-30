import type { SpecAtom, SpecCondition } from "../types";
import { parseFiniteNumberState } from "./number";

/**
 * Condition evaluation over a State_Timeline snapshot (Req 12.4–12.7, 12.9).
 * An entity is absent when `states` has no own entry for it; inherited keys
 * such as `constructor` never count as present.
 */

type States = Readonly<Record<string, string>>;

const hasOwn = Object.prototype.hasOwnProperty;

/** The entity's state, or `undefined` when it is absent (Req 12.4). */
function stateOf(states: States, entityId: string): string | undefined {
  return hasOwn.call(states, entityId) ? states[entityId] : undefined;
}

/**
 * Evaluates one Atom. Absent entity: `IS` false, `IS NOT` true, numeric false
 * (Req 12.4). `ABOVE v` is true exactly when the state is a Finite_Number_State
 * strictly greater than v, `BELOW v` strictly less; false otherwise
 * (Req 12.5–12.7).
 */
export function evalAtom(atom: SpecAtom, states: States): boolean {
  const state = stateOf(states, atom.entityId);
  if (atom.kind === "is") {
    const matches = state !== undefined && state === atom.state;
    return atom.negated ? !matches : matches;
  }
  const value = parseFiniteNumberState(state);
  if (value === undefined) {
    return false;
  }
  return atom.op === "above" ? value > atom.value : value < atom.value;
}

/** A SpecCondition is the conjunction of its Atoms (Req 12.9). */
export function evalCondition(cond: SpecCondition, states: States): boolean {
  return cond.every((atom) => evalAtom(atom, states));
}

/**
 * True when the entity of an Invariant `forbidden` or Response `required`
 * consequent is present and in exactly `target.state` (same as an `IS` Atom).
 */
export function stateMatches(
  target: { readonly entityId: string; readonly state: string },
  states: States,
): boolean {
  return stateOf(states, target.entityId) === target.state;
}
