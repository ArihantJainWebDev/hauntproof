import type { Diagnostic } from "../types";
import { err } from "./diagnostics";
import { levenshtein } from "./distance";
import type { Token } from "./tokenize";

/**
 * State and numeric-atom validation by Domain (Req 10).
 */

/** States every Fixed_State_Domain accepts in addition to its own. */
const COMMON_STATES = ["unknown", "unavailable"] as const;

const ON_OFF = ["on", "off", ...COMMON_STATES] as const;

/**
 * Fixed_State_Domain table (Req Glossary): Domain → Valid_States, including
 * `unknown` and `unavailable`. Any Domain not listed is not fixed-state.
 */
export const FIXED_STATE_DOMAINS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  light: ON_OFF,
  switch: ON_OFF,
  input_boolean: ON_OFF,
  binary_sensor: ON_OFF,
  lock: ["locked", "unlocked", ...COMMON_STATES],
  person: ["home", "not_home", ...COMMON_STATES],
  group: ["on", "off", "home", "not_home", ...COMMON_STATES],
});

/** Domain: the part of an entity ID before the first `.` (local copy). */
function domainOf(entityId: string): string {
  const dot = entityId.indexOf(".");
  return dot === -1 ? entityId : entityId.slice(0, dot);
}

/** Valid_States of the entity's Domain, or `undefined` if not fixed-state. */
function validStatesFor(entityId: string): readonly string[] | undefined {
  const domain = domainOf(entityId);
  return Object.prototype.hasOwnProperty.call(FIXED_STATE_DOMAINS, domain)
    ? FIXED_STATE_DOMAINS[domain]
    : undefined;
}

/** True when the entity's Domain is a Fixed_State_Domain. */
export function isFixedStateDomain(entityId: string): boolean {
  return validStatesFor(entityId) !== undefined;
}

/** Closest candidate by Levenshtein distance; ties broken lexicographically. */
function closest(target: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const d = levenshtein(target, c);
    if (d < bestDist || (d === bestDist && best !== undefined && c < best)) {
      best = c;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Check a state Token against the entity's Domain (Req 10.1, 10.2, 10.4).
 * Fixed_State_Domains: the state must be a Valid_State (case-sensitive);
 * otherwise an error at the state Token lists the Valid_States and suggests
 * the closest one. Other Domains accept any State_Token. Returns `null` when
 * the state is accepted.
 */
export function validateState(entityId: string, stateTok: Token): Diagnostic | null {
  const valid = validStatesFor(entityId);
  if (valid === undefined) return null;
  if (valid.includes(stateTok.text)) return null;

  const list = valid.map((s) => `"${s}"`).join(", ");
  const suggestion = closest(stateTok.text, valid);
  return err(
    `"${stateTok.text}" is not a valid state for ${entityId}. Valid states: ${list}.`,
    { range: stateTok.range, ...(suggestion !== undefined ? { suggestion } : {}) },
  );
}

/**
 * Reject an `ABOVE` / `BELOW` Atom on a Fixed_State_Domain entity (Req 10.3).
 * The error sits at the operator Token. Returns `null` when numeric atoms are
 * allowed for the entity's Domain.
 */
export function requireNumericDomain(entityId: string, opTok: Token): Diagnostic | null {
  if (!isFixedStateDomain(entityId)) return null;
  return err(
    `${entityId} has no numeric state, so ${opTok.text.toUpperCase()} cannot be used with it.`,
    { range: opTok.range },
  );
}
