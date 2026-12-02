import { isScalar } from "yaml";
import type { YAMLMap } from "yaml";
import { classifyEnabled } from "./enabled";
import type { EnabledValue } from "./enabled";
import { isStub } from "./stubs";

/** The first key of a mapping that the IR cannot represent. */
export type Offending =
  | { kind: "named" | "unknown"; label: string }
  | { kind: "enabled"; value: Exclude<EnabledValue, { kind: "on" }> };

/**
 * Text naming a mapping key in an Opaque reason: `String(key.value)` for a scalar key (the
 * Stub's tag when the value is a Stub), `"(empty key)"` for a null key and
 * `"(non-scalar key)"` for a collection (or alias) key. The label is only used in reason text.
 */
export function keyLabel(key: unknown): string {
  if (key === null || key === undefined) return "(empty key)";
  if (isScalar(key)) {
    if (isStub(key.value)) return key.value.tag;
    if (key.value === null || key.value === undefined) return "(empty key)";
    return String(key.value);
  }
  return "(non-scalar key)";
}

/**
 * Walks `map.items` in YAML document order (never `toJS`, so `<<` and integer keys are seen
 * as written) and returns the first offending key, or undefined when there is none.
 * `enabled` is checked first and classified from `enabledValue` (the plain value of the
 * `enabled` key) with `classifyEnabled`: a true-like value continues, anything else is
 * offending. Other keys in `allowed` continue, keys in `named` are reported as `named` and
 * every remaining key as `unknown`. Only a key whose scalar value is a string can match a
 * set. Pure and never throws.
 */
export function firstOffendingKey(
  map: YAMLMap,
  allowed: ReadonlySet<string>,
  named: ReadonlySet<string>,
  enabledValue: unknown,
): Offending | undefined {
  for (const pair of map.items) {
    const key: unknown = pair.key;
    const name = isScalar(key) && typeof key.value === "string" ? key.value : undefined;
    if (name === "enabled") {
      const value = classifyEnabled(enabledValue);
      if (value.kind === "on") continue;
      return { kind: "enabled", value };
    }
    if (name !== undefined && allowed.has(name)) continue;
    if (name !== undefined && named.has(name)) return { kind: "named", label: name };
    return { kind: "unknown", label: keyLabel(key) };
  }
  return undefined;
}
