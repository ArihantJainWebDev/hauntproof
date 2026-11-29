import type { Diagnostic, SourceRange } from "../types";
import { warn } from "./diagnostics";
import { isStub } from "./stubs";

/**
 * Req 8.11, 8.12, 4.9: derive an automation id.
 * A present `id` is converted with `String(id)`. A missing id, or a Stub id, becomes
 * `automation-<n>` where `n` is the 1-based position in the automation list.
 */
export function deriveAutomationId(rawId: unknown, position: number): string {
  if (rawId === undefined || rawId === null || isStub(rawId)) {
    return `automation-${position}`;
  }
  return String(rawId);
}

export interface IdCarrier {
  id: string;
  range?: SourceRange;
  /**
   * True when `id` was derived (`automation-<n>`) because the YAML wrote none. Derived ids
   * may be renamed; ids written in the YAML never are, except a repeat of a written id.
   */
  derived?: boolean;
}

/**
 * Req 8.15: post-pass over all automations. Ids written in the YAML are always kept (the
 * first occurrence of each). A later repeat of a written id, and a derived id that equals
 * a written id or an earlier derived id, is renamed to `<id>-<n>` with the smallest
 * n >= 2 that no other automation uses, written ids anywhere in the list included. One
 * warning Diagnostic per renamed automation. Example: `a, a, a-2` becomes `a, a-3, a-2`.
 * Mutates `id` in place and returns the warnings.
 */
export function dedupeAutomationIds(automations: readonly IdCarrier[]): Diagnostic[] {
  const writtenIds = new Set<string>();
  for (const automation of automations) {
    if (!automation.derived) writtenIds.add(automation.id);
  }

  // Pass 1: decide who keeps its id. Every kept id is reserved before any rename.
  const taken = new Set<string>();
  const renamed: IdCarrier[] = [];
  for (const automation of automations) {
    const keeps = automation.derived
      ? !writtenIds.has(automation.id) && !taken.has(automation.id)
      : !taken.has(automation.id);
    if (keeps) taken.add(automation.id);
    else renamed.push(automation);
  }

  // Pass 2: rename in list order to the next free suffix.
  const diagnostics: Diagnostic[] = [];
  for (const automation of renamed) {
    const original = automation.id;
    let n = 2;
    while (taken.has(`${original}-${n}`)) n += 1;
    const candidate = `${original}-${n}`;
    taken.add(candidate);
    automation.id = candidate;
    diagnostics.push(
      warn(`duplicate automation id "${original}", renamed to "${candidate}"`, {
        ...(automation.range !== undefined ? { range: automation.range } : {}),
      }),
    );
  }
  return diagnostics;
}