/**
 * Fix_Input validation (Requirements 1.3, 1.4, 1.6, 14.3).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Error Handling".
 *
 * Pure: no clock, no randomness, no throw, no catch. Expected failures are values.
 */

import { parseAutomations } from "../parse";
import type { Automation, IR } from "../types";
import type { FixError, FixInput } from "./types";

/** Property name that carries a SourceRange everywhere in the IR and diagnostics. */
const RANGE_KEY = "range";

/**
 * Structural deep equality over JSON-like values (plain objects, arrays, primitives).
 * A property whose value is `undefined` counts as absent, so `{ a: undefined }` equals `{}`.
 * When `ignoreRanges` is set, every `range` property is skipped at any depth.
 */
function deepEqual(a: unknown, b: unknown, ignoreRanges: boolean): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Number.isNaN(a) && Number.isNaN(b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;

  const aIsArray = Array.isArray(a);
  if (aIsArray !== Array.isArray(b)) return false;
  if (aIsArray) {
    const left = a as unknown[];
    const right = b as unknown[];
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      if (!deepEqual(left[i], right[i], ignoreRanges)) return false;
    }
    return true;
  }

  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = (rec: Record<string, unknown>): string[] =>
    Object.keys(rec).filter((k) => rec[k] !== undefined && !(ignoreRanges && k === RANGE_KEY));
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const k of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, k)) return false;
    if (!deepEqual(left[k], right[k], ignoreRanges)) return false;
  }
  return true;
}

/**
 * Structural deep equality over JSON-like values, keeping `range` properties. A property
 * whose value is `undefined` counts as absent. Used to compare trace steps (replayCheck.ts).
 */
export function structurallyEqual(a: unknown, b: unknown): boolean {
  return deepEqual(a, b, false);
}

/** True when two values are equal after removing every `range` (SourceRange) property. */
export function equalIgnoringRanges(a: unknown, b: unknown): boolean {
  return deepEqual(a, b, true);
}

/**
 * True when two IRs (automations, coverage and diagnostics) are equal after removing
 * every `range` (SourceRange) property.
 */
export function irEqualIgnoringRanges(a: IR, b: IR): boolean {
  return deepEqual(a, b, true);
}

/**
 * Id of the first automation, by list position, that differs between two automation lists
 * ignoring ranges, or `null` when the lists are equal. When the lists differ only in length,
 * the id of the first extra automation is returned. At a differing position the id from
 * `expected` is preferred, because that is the list the caller treats as the reference.
 */
export function firstDifferingAutomationId(expected: Automation[], actual: Automation[]): string | null {
  const n = Math.max(expected.length, actual.length);
  for (let i = 0; i < n; i++) {
    const e = expected[i];
    const a = actual[i];
    if (e !== undefined && a !== undefined && equalIgnoringRanges(e, a)) continue;
    // At least one side exists at index i < max length.
    const id = e?.id ?? a?.id;
    if (id !== undefined) return id;
  }
  return null;
}

/**
 * Validates a Fix_Input. Checks, in order:
 * 1. `finding_not_in_findings` (1.6): the Original_Finding is not an element of the
 *    Original_Findings. Membership is by identity or by deep equality, so a finding that
 *    crossed a structured-clone boundary (the web worker) still counts as an element.
 * 2. `finding_not_in_ir` (1.4): the first id of `involvedAutomationIds` absent from the IR.
 * 3. `source_mismatch` (1.3): `parseAutomations(yaml)` automations differ from the IR
 *    automations, ignoring ranges; names the first differing automation id.
 *
 * Returns `null` when the input is valid.
 */
export function validateInput(input: FixInput): FixError | null {
  const { finding, findings, ir, yaml } = input;

  if (!findings.some((f) => f === finding || deepEqual(f, finding, false))) {
    return { code: "finding_not_in_findings" };
  }

  const irIds = new Set(ir.automations.map((a) => a.id));
  for (const id of finding.involvedAutomationIds) {
    if (!irIds.has(id)) return { code: "finding_not_in_ir", automationId: id };
  }

  const reparsed = parseAutomations(yaml);
  const differing = firstDifferingAutomationId(ir.automations, reparsed.automations);
  if (differing !== null) return { code: "source_mismatch", automationId: differing };

  return null;
}
