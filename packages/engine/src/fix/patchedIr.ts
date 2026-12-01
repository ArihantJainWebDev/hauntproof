/**
 * Patched-IR check (Requirements 6.4, 6.5, F-14).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Data Models" (Expected_Edit_IR) and
 * "Error Handling" (`patch_mismatch`).
 *
 * Pure: no clock, no randomness, no throw, no catch. Expected failures are values.
 */

import type { Automation, Diagnostic, IR, SourcePos } from "../types";
import { equalIgnoringRanges, firstDifferingAutomationId } from "./input";
import type { FixError, TemplateName } from "./types";

/**
 * Error diagnostics of `patched` that have no counterpart in `original`.
 *
 * Matching ignores `range`, because an edit shifts the lines of everything after it; the
 * remaining fields (`severity`, `message`, `suggestion`, `path`) must be equal. Matching is
 * a multiset match: each original error absorbs at most one patched error, so a second copy
 * of an error that was already present once counts as new.
 */
function newErrorDiagnostics(original: Diagnostic[], patched: Diagnostic[]): Diagnostic[] {
  const unmatched = original.filter((d) => d.severity === "error");
  const fresh: Diagnostic[] = [];
  for (const d of patched) {
    if (d.severity !== "error") continue;
    const i = unmatched.findIndex((o) => equalIgnoringRanges(o, d));
    if (i === -1) fresh.push(d);
    else unmatched.splice(i, 1);
  }
  return fresh;
}

function posLeq(a: SourcePos, b: SourcePos): boolean {
  return a.line < b.line || (a.line === b.line && a.col <= b.col);
}

/** Id of the first automation whose source range contains the diagnostic's start, if any. */
function automationAt(automations: Automation[], d: Diagnostic): string | undefined {
  const at = d.range?.start;
  if (at === undefined) return undefined;
  for (const a of automations) {
    if (a.range !== undefined && posLeq(a.range.start, at) && posLeq(at, a.range.end)) return a.id;
  }
  return undefined;
}

/**
 * Checks Patched_IR against Expected_Edit_IR (F-14). Returns `null` when they agree, or a
 * `patch_mismatch` error for `templateName` when:
 *
 * 1. the Patched_IR automations differ from the Expected_Edit_IR automations ignoring source
 *    ranges. The error names the first differing automation id (by list position, preferring
 *    the Expected_Edit_IR id; for a length-only difference, the first extra automation); or
 * 2. Patched_IR has an error diagnostic that Original_IR does not have (matched ignoring
 *    ranges, see `newErrorDiagnostics`). `Diagnostic` carries no automation id, so the error
 *    names the Patched_IR automation whose source range contains the first new diagnostic's
 *    start position. When no automation contains it (no range, or the diagnostic lies outside
 *    every automation), it names `targetAutomationId`, or `""` when the caller gave none.
 *
 * Check 1 runs before check 2, so an automation difference is reported even when a new error
 * diagnostic also exists.
 */
export function comparePatchedIr(
  originalIr: IR,
  expectedEditIr: IR,
  patchedIr: IR,
  templateName: TemplateName,
  targetAutomationId?: string,
): FixError | null {
  const differing = firstDifferingAutomationId(expectedEditIr.automations, patchedIr.automations);
  if (differing !== null) return { code: "patch_mismatch", templateName, automationId: differing };

  const fresh = newErrorDiagnostics(originalIr.diagnostics, patchedIr.diagnostics);
  const first = fresh[0];
  if (first !== undefined) {
    const automationId = automationAt(patchedIr.automations, first) ?? targetAutomationId ?? "";
    return { code: "patch_mismatch", templateName, automationId };
  }

  return null;
}
