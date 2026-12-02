import type { Stub } from "../types";
import { isStub } from "./stubs";

export type EnabledValue =
  | { kind: "on" }
  | { kind: "off" }
  | { kind: "stub"; stub: Stub }
  | { kind: "other" };

/** Characters Python's str.strip() removes (str.isspace()). JavaScript's trim() differs: it keeps \x1c-\x1f and \x85 and removes \ufeff. */
const PY_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const PY_STRIP = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "g");
const TRUE_WORDS: ReadonlySet<string> = new Set(["1", "true", "yes", "on", "enable"]);
const FALSE_WORDS: ReadonlySet<string> = new Set(["0", "false", "no", "off", "disable"]);

/**
 * Classifies an `enabled` value like Home Assistant's cv.boolean at core commit e8ded26
 * (helpers/config_validation.py lines 213-226): bool as is; a string lowercased, then
 * stripped, then matched against the two word sets; a number is true unless it equals 0.
 * Anything cv.boolean rejects is "other" (HA then reads it as a template, CV L1964,
 * L1551-L1556, L1622-L1626). A Stub is reported separately (Req 4.7). Never throws.
 */
export function classifyEnabled(value: unknown): EnabledValue {
  if (isStub(value)) return { kind: "stub", stub: value };
  if (typeof value === "boolean") return value ? { kind: "on" } : { kind: "off" };
  if (typeof value === "string") {
    const word = value.toLowerCase().replace(PY_STRIP, "");
    if (TRUE_WORDS.has(word)) return { kind: "on" };
    if (FALSE_WORDS.has(word)) return { kind: "off" };
    return { kind: "other" };
  }
  if (typeof value === "number") return value !== 0 ? { kind: "on" } : { kind: "off" };
  return { kind: "other" };
}

/** Opaque reason for an `enabled` value that is false-like ("off") or not a boolean ("other"). */
export function enabledOpaqueReason(
  construct: "trigger" | "action" | "condition",
  kind: "off" | "other",
): string {
  return kind === "off" ? `${construct} disabled (enabled: false)` : `${construct} with non-boolean enabled`;
}
