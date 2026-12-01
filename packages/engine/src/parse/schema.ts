import { z } from "zod";
import type { Document, LineCounter } from "yaml";

// The deployed app's CSP has no 'unsafe-eval'. Zod's JIT probes for eval with `new Function("")`,
// which the CSP blocks and Firefox reports as an error. Jitless parsing never probes. This must run
// before any schema below is built, and this is the only module that builds zod schemas.
z.config({ jitless: true });
import type { Diagnostic, Opaque, SourceRange, Stub } from "../types";
import { err } from "./diagnostics";
import { isStub } from "./stubs";
import { REASON_ENTITY_ALL, REASON_NO_ENTITY_TARGET, entityMatchKeyword, splitEntityIdString } from "./entities";
import { toSourceRange } from "./range";

/** Path into the YAML document / Diagnostic path. */
export type Path = Array<string | number>;

/** Where Diagnostic ranges are resolved from. Both optional: ranges are best effort. */
export interface RangeSource {
  doc?: Document.Parsed;
  lineCounter?: LineCounter;
}

/** Resolves the SourceRange of the YAML node at `path`, if it exists. Never throws. */
export function rangeAtPath(src: RangeSource, path: Path): SourceRange | undefined {
  if (!src.doc || !src.lineCounter) return undefined;
  // yaml 2.9.1 Document.getIn / Collection.getIn / YAMLMap.get / YAMLSeq.get only walk
  // items and return undefined for missing keys or non-collections. They do not throw,
  // so there is no catch here.
  const node = src.doc.getIn(path, true) as { range?: readonly number[] | null } | undefined;
  return toSourceRange(node?.range, src.lineCounter);
}

function pathDiag(message: string, src: RangeSource, path: Path): Diagnostic {
  const range = rangeAtPath(src, path);
  return err(message, { path, ...(range ? { range } : {}) });
}

// ---------------------------------------------------------------------------
// Automation-level schema (normalised shape)
// ---------------------------------------------------------------------------

/** A list slot: a list, a single mapping (HA allows it), or a Stub for the whole value. */
const slot = z.union([z.array(z.unknown()), z.record(z.string(), z.unknown()), z.custom<Stub>(isStub)]);

/**
 * Normalised automation shape. Only structural problems fail here (Req 10.1):
 * wrong container types for the keys the mapper needs. Item contents are validated
 * per construct. Unknown keys are tolerated.
 */
export const automationSchema = z
  .object({
    id: z.unknown().optional(),
    alias: z.unknown().optional(),
    mode: z.unknown().optional(),
    triggers: slot.optional(),
    conditions: slot.optional(),
    actions: slot.optional(),
  })
  .passthrough();

export type ValidatedAutomation = z.infer<typeof automationSchema>;

/**
 * Validates one normalised automation. On failure it appends error Diagnostics
 * (with `path` and `range` when resolvable) and returns undefined so the caller
 * excludes this automation while siblings still parse (Req 10.4).
 * `basePath` is the automation's path in the YAML document, e.g. [2].
 */
export function validateAutomation(
  item: unknown,
  diagnostics: Diagnostic[],
  basePath: Path,
  src: RangeSource = {},
): ValidatedAutomation | undefined {
  const result = automationSchema.safeParse(item);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    const path: Path = [...basePath, ...issue.path.map((p) => (typeof p === "symbol" ? String(p) : p))];
    diagnostics.push(pathDiag(`invalid automation at ${path.join(".")}: ${issue.message}`, src, path));
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// entity_id
// ---------------------------------------------------------------------------

export type EntityIdResult =
  | { kind: "ok"; entityIds: string[] }
  | { kind: "stub"; stub: Stub }
  | { kind: "opaque"; opaque: Opaque; diagnostics: Diagnostic[] };

const stringList = z.array(z.string());

/**
 * Validates an `entity_id` value (string or list of strings) for one construct.
 * Failures are scoped to that construct: the caller replaces it with the returned
 * Opaque node (and records the CoverageItem). `path` is the path of the `entity_id`
 * value; the offending index is appended for non-string elements.
 *
 * `all` / `none` (HA comp_entity_ids, lower-cased): Opaque `entity_id: all, not expanded` /
 * `no entity target`. Actions get no Diagnostic (HA accepts them in action targets). Triggers
 * and conditions get an error Diagnostic like an empty list, because HA validates their
 * entity_id with entity_ids_or_uuids, which rejects both words.
 *
 * Empty list: conditions/triggers give `invalid entity_id: empty list` (with an error
 * Diagnostic); actions give `no entity target` (Req 13.4, no schema error).
 */
export function validateEntityId(
  value: unknown,
  construct: "trigger" | "condition" | "action",
  path: Path,
  constructRange: SourceRange | undefined,
  src: RangeSource = {},
): EntityIdResult {
  const opaque = (reason: string, diagnostics: Diagnostic[]): EntityIdResult => ({
    kind: "opaque",
    opaque: { kind: "opaque", reason, ...(constructRange ? { range: constructRange } : {}) },
    diagnostics,
  });

  if (isStub(value)) return { kind: "stub", stub: value };
  // HA comp_entity_ids: "all"/"none" (lower-cased, not stripped) are special scalar strings.
  const keyword = entityMatchKeyword(value);
  if (keyword) {
    const reason = keyword === "all" ? REASON_ENTITY_ALL : REASON_NO_ENTITY_TARGET;
    if (construct === "action") return opaque(reason, []);
    return opaque(reason, [pathDiag(`entity_id: ${keyword} is not valid here`, src, path)]);
  }
  // HA cv.entity_ids splits a string on commas and trims (see entities.ts).
  if (typeof value === "string") return { kind: "ok", entityIds: splitEntityIdString(value) };

  if (Array.isArray(value)) {
    if (value.length === 0) {
      if (construct === "action") return opaque("no entity target", []);
      return opaque("invalid entity_id: empty list", [
        pathDiag("entity_id must not be an empty list", src, path),
      ]);
    }
    const stubAt = value.find(isStub);
    if (stubAt !== undefined && value.every((v) => typeof v === "string" || isStub(v))) {
      return { kind: "stub", stub: stubAt as Stub };
    }
    const parsed = stringList.safeParse(value);
    if (parsed.success) return { kind: "ok", entityIds: parsed.data };
    const diagnostics = parsed.error.issues.map((issue) => {
      const idx = issue.path[0];
      const p: Path = typeof idx === "number" ? [...path, idx] : path;
      return pathDiag(`entity_id element at index ${String(idx)} must be a string`, src, p);
    });
    return opaque("invalid entity_id: non-string element", diagnostics);
  }

  return opaque("invalid entity_id: non-string element", [
    pathDiag("entity_id must be a string or a list of strings", src, path),
  ]);
}

// ---------------------------------------------------------------------------
// above / below
// ---------------------------------------------------------------------------

export type NumericResult =
  | { kind: "ok"; value: number }
  | { kind: "stub"; stub: Stub }
  | { kind: "error"; diagnostic: Diagnostic };

const finiteNumber = z.number().finite();

/** Validates a numeric `above`/`below` value (Req 10.6). `path` locates the value. */
export function validateNumber(value: unknown, path: Path, src: RangeSource = {}): NumericResult {
  if (isStub(value)) return { kind: "stub", stub: value };
  const parsed = finiteNumber.safeParse(value);
  if (parsed.success) return { kind: "ok", value: parsed.data };
  const field = String(path[path.length - 1] ?? "value");
  return { kind: "error", diagnostic: pathDiag(`${field} must be a number`, src, path) };
}
