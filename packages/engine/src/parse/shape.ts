import type { Diagnostic, SourceRange } from "../types";
import { err, info } from "./diagnostics";
import { isStub } from "./stubs";

export type Shape = "list" | "single-mapping" | "automation-key" | "stub" | "empty" | "unrecognised";

export interface ShapeResult {
  shape: Shape;
  /** Raw automation values (list items, or the single mapping). Empty unless shape is a usable one. */
  items: unknown[];
  /** Diagnostics for the zero-automation shapes (empty, stub, unrecognised). */
  diagnostics: Diagnostic[];
}

/**
 * Keys that identify a mapping as "describing one automation" (Req 1.6).
 * A mapping with none of these is not accepted as a single automation.
 */
const AUTOMATION_KEYS = [
  "trigger",
  "triggers",
  "condition",
  "conditions",
  "action",
  "actions",
  "alias",
  "id",
  "mode",
  "description",
  "use_blueprint",
] as const;

function isPlainMapping(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !isStub(v);
}

/**
 * Classifies the root value of a parsed YAML document (Req 1.4 to 1.10, 4.12).
 * `value` is the plain JS value (Stubs appear as `Stub` objects). Never throws.
 * `range` is the optional range of the root, attached to the Diagnostics.
 */
export function detectShape(value: unknown, range?: SourceRange): ShapeResult {
  const extras = range ? { range } : undefined;

  if (value === null || value === undefined) {
    return {
      shape: "empty",
      items: [],
      diagnostics: [info("No automations were found: the input is empty or contains only comments.", extras)],
    };
  }

  if (isStub(value)) return stubResult(value.tag, extras);

  if (Array.isArray(value)) return { shape: "list", items: value, diagnostics: [] };

  if (isPlainMapping(value)) {
    if (Object.prototype.hasOwnProperty.call(value, "automation")) {
      const inner = value["automation"];
      if (Array.isArray(inner)) return { shape: "automation-key", items: inner, diagnostics: [] };
      if (isStub(inner)) return stubResult(inner.tag, extras);
      return unrecognised(extras);
    }
    if (AUTOMATION_KEYS.some((k) => Object.prototype.hasOwnProperty.call(value, k))) {
      return { shape: "single-mapping", items: [value], diagnostics: [] };
    }
  }

  return unrecognised(extras);
}

function stubResult(tag: string, extras: { range: SourceRange } | undefined): ShapeResult {
  return {
    shape: "stub",
    items: [],
    diagnostics: [
      info(
        `No automations were found: the automations are loaded from a file with ${tag}. Paste the contents of the included file instead.`,
        { ...extras, suggestion: "Paste the contents of the included file into the input." },
      ),
    ],
  };
}

function unrecognised(extras: { range: SourceRange } | undefined): ShapeResult {
  return {
    shape: "unrecognised",
    items: [],
    diagnostics: [
      err(
        "Unrecognised input. Expected one of three shapes: a list of automations, a single automation mapping, or a mapping with an `automation:` key whose value is a list.",
        extras,
      ),
    ],
  };
}
