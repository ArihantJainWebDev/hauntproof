import { isMap } from "yaml";
import type { Document, LineCounter, YAMLMap } from "yaml";
import type { Diagnostic, NumericStateTrigger, Opaque, SourceRange, StateTrigger, Stub, Trigger } from "../types";
import type { ParseCtx } from "./context";
import { err } from "./diagnostics";
import { checkEntityDomain } from "./domains";
import { convertDuration } from "./durations";
import { enabledOpaqueReason } from "./enabled";
import { firstOffendingKey } from "./keyWalk";
import { MAX_ALIAS_COUNT } from "./yamlDocument";
import type { RawItem } from "./normalise";
import { toSourceRange } from "./range";
import { rangeAtPath, validateEntityId, validateNumber } from "./schema";
import type { Path } from "./schema";
import { isStub, stubbedOpaque } from "./stubs";

/** What the trigger mapper needs to read values and resolve ranges. */
export interface MapEnv {
  doc: Document.Parsed;
  lineCounter: LineCounter;
}

/**
 * Adds the CoverageItem for an Opaque node (Req 9.3) and builds it. Every Opaque node is
 * created here so each one is listed exactly once.
 */
function makeOpaque(
  reason: string,
  range: SourceRange | undefined,
  ctx: ParseCtx,
  automationId: string,
): Opaque {
  const opaque: Opaque = { kind: "opaque", reason };
  if (range) opaque.range = range;
  ctx.unsupported.push({ automationId, reason, ...(range ? { range } : {}) });
  return opaque;
}

function stubOpaque(stub: Stub, range: SourceRange | undefined, ctx: ParseCtx, automationId: string): Opaque {
  return makeOpaque(stubbedOpaque(stub).reason, range, ctx, automationId);
}

/** Keys every modelled trigger may carry: the type key, values the IR reads, and keys with no effect on firing. */
const NEUTRAL_TRIGGER_KEYS: ReadonlySet<string> = new Set([
  "trigger",
  "platform",
  "entity_id",
  "for",
  "id",
  "alias",
  "variables",
  "note",
]);
/** Keys the IR represents, per trigger type. */
const MODELLED_TRIGGER_KEYS = {
  state: new Set(["from", "to"]),
  numeric_state: new Set(["above", "below"]),
} as const;
/** Home Assistant keys the IR cannot represent, reported by name. */
const NAMED_TRIGGER_KEYS = {
  state: new Set(["attribute", "not_from", "not_to", "options"]),
  numeric_state: new Set(["attribute", "value_template", "options"]),
} as const;
const ALLOWED_TRIGGER_KEYS = {
  state: new Set([...NEUTRAL_TRIGGER_KEYS, ...MODELLED_TRIGGER_KEYS.state]),
  numeric_state: new Set([...NEUTRAL_TRIGGER_KEYS, ...MODELLED_TRIGGER_KEYS.numeric_state]),
} as const;

/**
 * Returns the Opaque trigger for the first key in YAML document order that the IR cannot
 * represent (a named key, an unknown key, or `enabled` that is not true-like), or undefined
 * when every key is neutral or modelled. `opaque` and `stubbed` each add one CoverageItem.
 */
function unmodelledKeyOpaque(
  map: YAMLMap,
  type: "state" | "numeric_state",
  fields: Record<string, unknown>,
  opaque: (reason: string) => Opaque,
  stubbed: (stub: Stub) => Opaque,
): Opaque | undefined {
  const off = firstOffendingKey(map, ALLOWED_TRIGGER_KEYS[type], NAMED_TRIGGER_KEYS[type], fields["enabled"]);
  if (!off) return undefined;
  if (off.kind === "enabled") {
    return off.value.kind === "stub"
      ? stubbed(off.value.stub)
      : opaque(enabledOpaqueReason("trigger", off.value.kind));
  }
  if (off.kind === "named") return opaque(`${type} trigger with ${off.label}`);
  return opaque(`${type} trigger with unknown key: ${off.label}`);
}

type StateListResult =
  | { kind: "ok"; values?: string[] }
  | { kind: "stub"; stub: Stub }
  | { kind: "error"; diagnostic: Diagnostic };

/** `from` / `to`: a string or number, or a list of them. Absent or null means "not set". */
function readStateList(value: unknown, path: Path, env: MapEnv): StateListResult {
  if (value === undefined || value === null) return { kind: "ok" };
  if (isStub(value)) return { kind: "stub", stub: value };
  const items = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const [i, item] of items.entries()) {
    if (isStub(item)) return { kind: "stub", stub: item };
    if (typeof item === "string") out.push(item);
    else if (typeof item === "number" && Number.isFinite(item)) out.push(String(item));
    else {
      const p: Path = Array.isArray(value) ? [...path, i] : path;
      const range = rangeAtPath(env, p);
      return {
        kind: "error",
        diagnostic: err(`${String(path[path.length - 1])} must be a string or a list of strings`, {
          path: p,
          ...(range ? { range } : {}),
        }),
      };
    }
  }
  return { kind: "ok", values: out };
}

/**
 * Maps one normalised trigger item to a `StateTrigger`, `NumericStateTrigger` or `Opaque`
 * (Req 8.1, 8.2, 8.3, 9.1, 9.2). Values are data only: templates are never evaluated.
 * Every Opaque result adds one CoverageItem to `ctx.unsupported` (Req 9.3). A Stub in any
 * mapped field makes the whole trigger Opaque (Req 4.7). A key the IR cannot represent
 * (`attribute`, `not_from`, `not_to`, `value_template`, `options`, any key not in the Home
 * Assistant schema for the type) or an `enabled` value that is not true-like makes an
 * otherwise modelled trigger Opaque. The first such key in YAML document order names the
 * reason. `path` locates the trigger item in the YAML document, for Diagnostic paths and
 * ranges.
 */
export function mapTrigger(
  item: RawItem,
  ctx: ParseCtx,
  automationId: string,
  path: Path,
  env: MapEnv,
): Trigger {
  const range = toSourceRange(item.node?.range, env.lineCounter);
  const opaque = (reason: string): Opaque => makeOpaque(reason, range, ctx, automationId);

  const js: unknown = item.node ? item.node.toJS(env.doc, { maxAliasCount: MAX_ALIAS_COUNT }) : null;
  if (isStub(js)) return stubOpaque(js, range, ctx, automationId);
  if (!isMap(item.node) || typeof js !== "object" || js === null || Array.isArray(js)) {
    return opaque("trigger is not a mapping");
  }
  const map = item.node as YAMLMap;
  const stubbed = (s: Stub): Opaque => stubOpaque(s, range, ctx, automationId);
  const fields = js as Record<string, unknown>;

  const type: unknown = item.typeNode ? item.typeNode.toJS(env.doc, { maxAliasCount: MAX_ALIAS_COUNT }) : undefined;
  if (isStub(type)) return stubOpaque(type, range, ctx, automationId);
  if (typeof type !== "string") return opaque("trigger has no valid type");
  if (type !== "state" && type !== "numeric_state") return opaque(`unsupported trigger type: ${type}`);

  // entity_id
  const entityPath: Path = [...path, "entity_id"];
  const entityRange = rangeAtPath(env, entityPath) ?? range;
  if (fields["entity_id"] === undefined || fields["entity_id"] === null) {
    ctx.diagnostics.push(
      err(`${type} trigger has no entity_id`, { path: entityPath, ...(range ? { range } : {}) }),
    );
    return opaque("invalid entity_id: missing");
  }
  const entity = validateEntityId(fields["entity_id"], "trigger", entityPath, range, env);
  if (entity.kind === "stub") return stubOpaque(entity.stub, range, ctx, automationId);
  if (entity.kind === "opaque") {
    ctx.diagnostics.push(...entity.diagnostics);
    return opaque(entity.opaque.reason);
  }
  for (const id of entity.entityIds) {
    const d = checkEntityDomain(id, entityRange);
    if (d) ctx.diagnostics.push(d);
  }

  // for
  let forMs: number | undefined;
  const forValue = fields["for"];
  if (forValue !== undefined && forValue !== null) {
    if (isStub(forValue)) return stubOpaque(forValue, range, ctx, automationId);
    const forRange = rangeAtPath(env, [...path, "for"]) ?? range;
    const converted = convertDuration(forValue, forRange);
    if ("opaqueReason" in converted) {
      if (converted.diagnostic) ctx.diagnostics.push(converted.diagnostic);
      return opaque(converted.opaqueReason);
    }
    forMs = converted.ms;
  }

  if (type === "state") {
    const from = readStateList(fields["from"], [...path, "from"], env);
    if (from.kind === "stub") return stubOpaque(from.stub, range, ctx, automationId);
    if (from.kind === "error") {
      ctx.diagnostics.push(from.diagnostic);
      return opaque("invalid from value");
    }
    const to = readStateList(fields["to"], [...path, "to"], env);
    if (to.kind === "stub") return stubOpaque(to.stub, range, ctx, automationId);
    if (to.kind === "error") {
      ctx.diagnostics.push(to.diagnostic);
      return opaque("invalid to value");
    }
    const unmodelled = unmodelledKeyOpaque(map, "state", fields, opaque, stubbed);
    if (unmodelled) return unmodelled;
    const trigger: StateTrigger = { kind: "state", entityIds: entity.entityIds };
    if (from.values) trigger.from = from.values;
    if (to.values) trigger.to = to.values;
    if (forMs !== undefined) trigger.for = forMs;
    if (range) trigger.range = range;
    return trigger;
  }

  const trigger: NumericStateTrigger = { kind: "numeric_state", entityIds: entity.entityIds };
  for (const bound of ["above", "below"] as const) {
    const value = fields[bound];
    if (value === undefined) continue;
    const n = validateNumber(value, [...path, bound], env);
    if (n.kind === "stub") return stubOpaque(n.stub, range, ctx, automationId);
    if (n.kind === "error") {
      ctx.diagnostics.push(n.diagnostic);
      return opaque(`invalid ${bound} value`);
    }
    trigger[bound] = n.value;
  }
  const unmodelled = unmodelledKeyOpaque(map, "numeric_state", fields, opaque, stubbed);
  if (unmodelled) return unmodelled;
  if (forMs !== undefined) trigger.for = forMs;
  if (range) trigger.range = range;
  return trigger;
}
