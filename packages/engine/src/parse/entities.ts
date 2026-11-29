import { isStub } from "./stubs";

/** Req 13: resolve the entity IDs an action addresses. */

export type EntityResolution = { entityIds: string[] } | { opaqueReason: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Reads one entity_id source. Returns the IDs and whether a non-string element was seen.
 * A top-level string is split on commas and trimmed, as HA's `cv.entity_ids`
 * (via `_entity_ids`: `[ent_id.strip() for ent_id in value.split(",")]`, used by
 * `comp_entity_ids`) does. List elements are not split. A string with an empty
 * segment (e.g. "a,,b") is rejected by HA, so it is left unsplit.
 * Stubs are ignored here (the action mapper handles them). Absent/null is not an error.
 */
export function splitEntityIdString(value: string): string[] {
  const parts = value.split(",").map((s) => s.trim());
  return parts.every((s) => s !== "") ? parts : [value];
}

function readIds(value: unknown): { ids: string[]; nonString: boolean } {
  if (typeof value === "string") {
    return { ids: splitEntityIdString(value), nonString: false };
  }
  if (Array.isArray(value)) {
    const ids = value.filter((v): v is string => typeof v === "string");
    return { ids, nonString: value.some((v) => typeof v !== "string" && !isStub(v)) };
  }
  if (value === undefined || value === null || isStub(value)) return { ids: [], nonString: false };
  return { ids: [], nonString: true };
}

const UNSUPPORTED_TARGET_KEYS = ["area_id", "device_id"] as const;

export function resolveEntityIds(actionNode: unknown): EntityResolution {
  const action = isRecord(actionNode) ? actionNode : {};
  const target = isRecord(action["target"]) ? action["target"] : {};
  const data = isRecord(action["data"]) ? action["data"] : {};

  // Req 13.3: area_id/device_id anywhere makes the action opaque, even with entity_id.
  const found: string[] = [];
  for (const key of UNSUPPORTED_TARGET_KEYS) {
    if (key in target || key in action || key in data) found.push(key);
  }
  if (found.length > 0) {
    return { opaqueReason: `unsupported target type (${found.join(", ")})` };
  }

  // Req 13.2: first-seen order, first occurrence kept.
  const seen = new Set<string>();
  const entityIds: string[] = [];
  let nonString = false;
  for (const source of [target["entity_id"], action["entity_id"], data["entity_id"]]) {
    const read = readIds(source);
    if (read.nonString) nonString = true;
    for (const id of read.ids) {
      if (!seen.has(id)) {
        seen.add(id);
        entityIds.push(id);
      }
    }
  }

  // A non-string element makes the action opaque (same reason as triggers and conditions).
  if (nonString) return { opaqueReason: "invalid entity_id: non-string element" };
  if (entityIds.length === 0) return { opaqueReason: "no entity target" };
  return { entityIds };
}
