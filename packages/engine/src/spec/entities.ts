import type { Condition, Diagnostic, IR, Layout } from "../types";
import { err } from "./diagnostics";
import { levenshtein } from "./distance";
import { isEntityIdToken, type Token } from "./tokenize";

/**
 * Entity validation for house-spec Sentences (Req 8.7, 9).
 */

export interface KnownEntities {
  /** Every entity ID the IR and optional Layout reference (Req 9.1). Sorted, de-duplicated. */
  ids: string[];
}

/** Code-unit order, independent of locale. */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Domain: the part of an entity ID before the first `.`. */
export function domainOf(id: string): string {
  const dot = id.indexOf(".");
  return dot < 0 ? id : id.slice(0, dot);
}

/**
 * Closest known entity by Levenshtein distance, ties broken by the
 * lexicographically smallest ID (Req 9.3). `undefined` when `ids` is empty (Req 9.5).
 */
function closestEntity(target: string, ids: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDist = Infinity;
  for (const id of ids) {
    const d = levenshtein(target, id);
    if (d < bestDist || (d === bestDist && best !== undefined && compareIds(id, best) < 0)) {
      best = id;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Validate an `<entity>` Token. Returns `undefined` when the Token is an
 * Entity_ID_Token in Known_Entities, otherwise one error Diagnostic at the
 * Token (Req 8.7, 9.2). For an unknown entity the Diagnostic names it and, when
 * Known_Entities is not empty, carries the closest ID as `suggestion`
 * (Req 9.3, 9.5). Callers call this once per entity Token, so several unknown
 * Tokens give several Diagnostics (Req 9.4).
 */
export function validateEntity(tok: Token, known: KnownEntities): Diagnostic | undefined {
  if (!isEntityIdToken(tok.text)) {
    return err(
      `Expected an entity ID of the form \`domain.object_id\` (for example \`light.hall\`), found "${tok.text}".`,
      { range: tok.range },
    );
  }
  if (known.ids.includes(tok.text)) return undefined;
  const suggestion = closestEntity(tok.text, known.ids);
  const base = `Unknown entity "${tok.text}": it is not used by any automation or listed in the layout.`;
  if (suggestion === undefined) return err(base, { range: tok.range });
  return err(`${base} Did you mean "${suggestion}"?`, { range: tok.range, suggestion });
}

function collectFromCondition(c: Condition, out: Set<string>): void {
  switch (c.kind) {
    case "state":
    case "numeric_state":
      out.add(c.entityId);
      return;
    case "and":
    case "or":
    case "not":
      for (const sub of c.conditions) collectFromCondition(sub, out);
      return;
    case "opaque":
      return;
  }
}

/**
 * Build Known_Entities from the IR and optional Layout (Glossary
 * Known_Entities, Req 9.1): trigger `entityIds`, condition `entityId` at any
 * nesting depth, service action `entityIds`, and Layout `lights[].entityId`,
 * `luxSensors`, `motionSensors`, `doors`. Sorted and de-duplicated.
 */
export function collectKnownEntities(ir: IR, layout?: Layout): KnownEntities {
  const out = new Set<string>();
  for (const a of ir.automations) {
    for (const t of a.triggers) {
      if (t.kind === "state" || t.kind === "numeric_state") {
        for (const id of t.entityIds) out.add(id);
      }
    }
    for (const c of a.conditions) collectFromCondition(c, out);
    for (const act of a.actions) {
      if (act.kind === "service") {
        for (const id of act.entityIds) out.add(id);
      }
    }
  }
  if (layout !== undefined) {
    for (const area of layout.areas) {
      for (const l of area.lights) out.add(l.entityId);
      for (const id of area.luxSensors) out.add(id);
      for (const id of area.motionSensors) out.add(id);
      for (const id of area.doors) out.add(id);
    }
  }
  return { ids: [...out].sort(compareIds) };
}
