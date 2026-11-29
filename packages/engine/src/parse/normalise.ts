import { isMap, isPair, isScalar, isSeq } from "yaml";
import type { LineCounter, Node, Pair, YAMLMap } from "yaml";
import type { Diagnostic, SourceRange, Stub } from "../types";
import { warn } from "./diagnostics";
import { toSourceRange } from "./range";
import { isStub } from "./stubs";

/**
 * Internal (not exported from types.ts): an automation after legacy/modern key
 * resolution, still holding YAML nodes so later steps can extract ranges.
 */

/** One trigger, condition or action item with its type key resolved. */
export interface RawItem {
  /** The original YAML node of the item (map, scalar, ...). */
  node: Node | null;
  /** Value node of `platform`/`trigger` (triggers) or `service`/`action` (actions); undefined elsewhere or when absent. */
  typeNode?: Node | null;
  /** The key actually used for `typeNode`. */
  typeKey?: string;
}

/** A trigger/condition/action list slot. */
export type RawList =
  /** Items of a sequence, or the single item when the value was one mapping. */
  | { kind: "items"; node: Node | null; items: RawItem[] }
  /** The whole slot value is a Stub (e.g. `actions: !include a.yaml`). */
  | { kind: "stub"; node: Node; stub: Stub }
  /** Present but neither a sequence nor a mapping; schema validation reports it. */
  | { kind: "invalid"; node: Node | null };

export interface RawAutomation {
  /** The automation mapping. */
  node: YAMLMap;
  range?: SourceRange;
  /** Absent when the automation has no such key. */
  triggers?: RawList;
  conditions?: RawList;
  actions?: RawList;
  /** Value nodes for scalar-ish fields. */
  id?: Node | null;
  alias?: Node | null;
  mode?: Node | null;
}

export interface NormaliseEnv {
  lineCounter: LineCounter;
  diagnostics: Diagnostic[];
}

function keyName(pair: Pair): string | undefined {
  return isScalar(pair.key) && typeof pair.key.value === "string" ? pair.key.value : undefined;
}

function findPair(map: YAMLMap, name: string): Pair | undefined {
  for (const item of map.items) {
    if (isPair(item) && keyName(item) === name) return item;
  }
  return undefined;
}

function rangeOf(node: unknown, env: NormaliseEnv): SourceRange | undefined {
  const r = (node as { range?: readonly number[] | null } | null | undefined)?.range;
  return toSourceRange(r, env.lineCounter);
}

/**
 * Picks the modern key when both are present (warning, Req 7.9), otherwise whichever exists.
 */
function resolveField(
  map: YAMLMap,
  modern: string,
  legacy: string,
  env: NormaliseEnv,
): { pair: Pair; key: string } | undefined {
  const m = findPair(map, modern);
  const l = findPair(map, legacy);
  if (m && l) {
    const range = rangeOf(l.key, env);
    env.diagnostics.push(
      warn(`both "${legacy}" and "${modern}" are present; using "${modern}" and ignoring "${legacy}"`, {
        ...(range ? { range } : {}),
      }),
    );
    return { pair: m, key: modern };
  }
  if (m) return { pair: m, key: modern };
  if (l) return { pair: l, key: legacy };
  return undefined;
}

function normaliseItem(
  item: unknown,
  typeModern: string | undefined,
  typeLegacy: string | undefined,
  env: NormaliseEnv,
): RawItem {
  const raw: RawItem = { node: (item as Node | null) ?? null };
  if (typeModern && typeLegacy && isMap(item)) {
    const f = resolveField(item, typeModern, typeLegacy, env);
    if (f) {
      raw.typeNode = f.pair.value as Node | null;
      raw.typeKey = f.key;
    }
  }
  return raw;
}

function normaliseList(
  value: unknown,
  typeModern: string | undefined,
  typeLegacy: string | undefined,
  env: NormaliseEnv,
): RawList {
  const node = (value as Node | null) ?? null;
  if (isScalar(value) && isStub(value.value)) {
    return { kind: "stub", node: value, stub: value.value };
  }
  if (isSeq(value)) {
    return {
      kind: "items",
      node,
      items: value.items.map((i) => normaliseItem(i, typeModern, typeLegacy, env)),
    };
  }
  if (isMap(value)) {
    return { kind: "items", node, items: [normaliseItem(value, typeModern, typeLegacy, env)] };
  }
  return { kind: "invalid", node };
}

/**
 * Resolves legacy/modern keys of one automation mapping (Req 7.1-7.5, 7.9).
 * Returns undefined when `node` is not a mapping (callers handle Stub/invalid items).
 */
export function normaliseAutomation(node: unknown, env: NormaliseEnv): RawAutomation | undefined {
  if (!isMap(node)) return undefined;
  const raw: RawAutomation = { node };
  const range = rangeOf(node, env);
  if (range) raw.range = range;

  const t = resolveField(node, "triggers", "trigger", env);
  if (t) raw.triggers = normaliseList(t.pair.value, "trigger", "platform", env);

  const c = resolveField(node, "conditions", "condition", env);
  if (c) raw.conditions = normaliseList(c.pair.value, undefined, undefined, env);

  const a = resolveField(node, "actions", "action", env);
  if (a) raw.actions = normaliseList(a.pair.value, "action", "service", env);

  const id = findPair(node, "id");
  if (id) raw.id = id.value as Node | null;
  const alias = findPair(node, "alias");
  if (alias) raw.alias = alias.value as Node | null;
  const mode = findPair(node, "mode");
  if (mode) raw.mode = mode.value as Node | null;

  return raw;
}
