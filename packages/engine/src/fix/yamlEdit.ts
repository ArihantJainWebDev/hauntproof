/**
 * YAML text editing for the fix templates (Requirement 6.1, 6.2, 6.3, 6.6; F-12; D-FIX-1).
 *
 * Templates edit the `yaml` library Document obtained with `parseDocument` from the user's
 * text and serialise it again, so comments are kept. Every edit runs inside `editYaml`,
 * which holds the only try/catch in `src/fix/`: it wraps the edit callback (the `yaml`
 * Document mutation calls) and `Document.toString`. An unexpected library error comes
 * back as `{ code: "internal" }` with a message starting with FIX_INTERNAL_ERROR_PREFIX.
 *
 * Automations are located the way the parser indexes them: `parseAutomations` runs on the
 * same LF text, and each IR automation is matched to its mapping node by the start
 * position of its source range. Ids therefore follow the parser exactly, including derived
 * `automation-<n>` ids and de-duplicated ids.
 */

import { LineCounter, Pair, Scalar, YAMLMap, YAMLSeq, isMap, isNode, isPair, isScalar, isSeq, parseDocument } from "yaml";
import type { Document, Node } from "yaml";
import { parseAutomations } from "../parse";
import { FIX_INTERNAL_ERROR_PREFIX } from "./types";
import type { FixError } from "./types";

/**
 * Serialisation options. `lineWidth: 0` stops the serialiser from folding long scalars and
 * `flowCollectionPadding: false` keeps `[a, b]` as written; with both, an unedited
 * document serialises back unchanged in the common cases (the Hollow House byte-for-byte).
 */
const TO_STRING_OPTIONS = { lineWidth: 0, flowCollectionPadding: false } as const;

/** Root shape of the document, matching `detectShape` in `src/parse/shape.ts`. */
export type DocShape = "list" | "automation-key" | "single-mapping" | "other";

export type KeyStyleName = "legacy" | "modern";

/**
 * The keys one automation uses (Requirement 6.3). Legacy is `trigger`/`platform`/`service`,
 * modern is `triggers`/`trigger`/`action`. Each key is read from the automation where it is
 * present; a missing key falls back to the automation's overall style.
 */
export interface KeyStyle {
  style: KeyStyleName;
  triggersKey: "triggers" | "trigger";
  conditionsKey: "conditions" | "condition";
  actionsKey: "actions" | "action";
  /** Type key inside a trigger item. */
  triggerTypeKey: "trigger" | "platform";
  /** Type key inside a service-call action item. */
  actionTypeKey: "action" | "service";
}

/** One automation mapping of the document, keyed by its IR id. */
export interface AutomationNode {
  automationId: string;
  /** 0-based index in the automation sequence; 0 for a single mapping. */
  index: number;
  map: YAMLMap;
  style: KeyStyle;
}

/** A loaded document ready for editing. Each `editYaml` call loads its own copy. */
export interface EditableYaml {
  /** The input text with `\r\n` normalised to `\n` (D-FIX-1). */
  text: string;
  doc: Document.Parsed;
  lineCounter: LineCounter;
  shape: DocShape;
  /** Every automation mapping the parser turned into an IR automation, in list order. */
  automations: AutomationNode[];
}

export type InternalError = Extract<FixError, { code: "internal" }>;

export type EditYamlResult<T> =
  | { ok: true; text: string; value: T }
  | { ok: false; error: InternalError };

/** A value a helper writes: a ready node, or a primitive wrapped in a plain Scalar. */
export type EditValue = Node | string | number | boolean;

/** D-FIX-1: the Fix_Engine works in LF throughout. */
export function normaliseLineEndings(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

function internalError(detail: string): InternalError {
  return { code: "internal", message: `${FIX_INTERNAL_ERROR_PREFIX}: ${detail}` };
}

function detectDocShape(doc: Document.Parsed): DocShape {
  const contents = doc.contents;
  if (isSeq(contents)) return "list";
  if (isMap(contents)) {
    if (contents.has("automation")) return isSeq(contents.get("automation", true)) ? "automation-key" : "other";
    return "single-mapping";
  }
  return "other";
}

/** The automation sequence for the `list` and `automation-key` shapes, else undefined. */
export function automationSequence(e: EditableYaml): YAMLSeq | undefined {
  if (e.shape === "list" && isSeq(e.doc.contents)) return e.doc.contents;
  if (e.shape === "automation-key" && isMap(e.doc.contents)) {
    const seq = e.doc.contents.get("automation", true);
    if (isSeq(seq)) return seq;
  }
  return undefined;
}

/** Modern key when present (the parser prefers it), else the legacy key, else undefined. */
function presentKey<M extends string, L extends string>(map: YAMLMap, modern: M, legacy: L): M | L | undefined {
  if (map.has(modern)) return modern;
  if (map.has(legacy)) return legacy;
  return undefined;
}

/**
 * Items of a trigger/condition/action slot, as the parser sees them: the items of a
 * sequence, or the one mapping when the slot is a single mapping. Index i is IR index i.
 */
export function listItems(map: YAMLMap, key: string): unknown[] {
  const value = map.get(key, true);
  if (isSeq(value)) return value.items;
  if (isMap(value)) return [value];
  return [];
}

/** The slot's sequence node, when the slot is written as a sequence. */
export function listSeq(map: YAMLMap, key: string): YAMLSeq | undefined {
  const value = map.get(key, true);
  return isSeq(value) ? value : undefined;
}

function itemTypeKey<M extends string, L extends string>(items: unknown[], modern: M, legacy: L): M | L | undefined {
  for (const item of items) {
    if (!isMap(item)) continue;
    const key = presentKey(item, modern, legacy);
    if (key !== undefined) return key;
  }
  return undefined;
}

/** Requirement 6.3: the key style of one automation mapping. */
export function detectKeyStyle(map: YAMLMap): KeyStyle {
  const triggersKey = presentKey(map, "triggers", "trigger");
  const conditionsKey = presentKey(map, "conditions", "condition");
  const actionsKey = presentKey(map, "actions", "action");
  const style: KeyStyleName =
    triggersKey !== undefined
      ? triggersKey === "triggers" ? "modern" : "legacy"
      : actionsKey !== undefined
        ? actionsKey === "actions" ? "modern" : "legacy"
        : conditionsKey !== undefined
          ? conditionsKey === "conditions" ? "modern" : "legacy"
          : "modern";
  const modern = style === "modern";
  const resolvedTriggersKey = triggersKey ?? (modern ? "triggers" : "trigger");
  const resolvedActionsKey = actionsKey ?? (modern ? "actions" : "action");
  return {
    style,
    triggersKey: resolvedTriggersKey,
    conditionsKey: conditionsKey ?? (modern ? "conditions" : "condition"),
    actionsKey: resolvedActionsKey,
    triggerTypeKey:
      itemTypeKey(listItems(map, resolvedTriggersKey), "trigger", "platform") ?? (modern ? "trigger" : "platform"),
    actionTypeKey:
      itemTypeKey(listItems(map, resolvedActionsKey), "action", "service") ?? (modern ? "action" : "service"),
  };
}

function samePosition(
  offset: number | undefined,
  lineCounter: LineCounter,
  start: { line: number; col: number },
): boolean {
  if (offset === undefined || !Number.isFinite(offset)) return false;
  const pos = lineCounter.linePos(offset);
  return pos.line === start.line && pos.col === start.col;
}

function indexAutomations(text: string, doc: Document.Parsed, lineCounter: LineCounter, shape: DocShape): AutomationNode[] {
  const candidates: Array<{ map: YAMLMap; index: number }> = [];
  if (shape === "single-mapping" && isMap(doc.contents)) {
    candidates.push({ map: doc.contents, index: 0 });
  } else {
    const seq = isSeq(doc.contents)
      ? doc.contents
      : shape === "automation-key" && isMap(doc.contents)
        ? doc.contents.get("automation", true)
        : undefined;
    if (isSeq(seq)) {
      seq.items.forEach((item, index) => {
        if (isMap(item)) candidates.push({ map: item, index });
      });
    }
  }

  const result: AutomationNode[] = [];
  for (const automation of parseAutomations(text).automations) {
    const start = automation.range?.start;
    if (start === undefined) continue;
    const found = candidates.find((c) => samePosition(c.map.range?.[0], lineCounter, start));
    if (found === undefined) continue;
    result.push({ automationId: automation.id, index: found.index, map: found.map, style: detectKeyStyle(found.map) });
  }
  return result;
}

/** Loads LF-normalised text into an editable Document with a LineCounter. */
export function loadEditable(yaml: string): EditableYaml {
  const text = normaliseLineEndings(yaml);
  const lineCounter = new LineCounter();
  // No customTags: tags such as `!secret` keep their text and are written back unchanged.
  const doc = parseDocument(text, { lineCounter });
  const shape = detectDocShape(doc);
  return { text, doc, lineCounter, shape, automations: indexAutomations(text, doc, lineCounter, shape) };
}

/** The mapping node of the automation with this IR id, or undefined. */
export function locateAutomation(e: EditableYaml, automationId: string): AutomationNode | undefined {
  return e.automations.find((a) => a.automationId === automationId);
}

/** Trigger item `index` of an automation (IR trigger index), when it is a mapping. */
export function triggerNode(a: AutomationNode, index: number): YAMLMap | undefined {
  const item = listItems(a.map, a.style.triggersKey)[index];
  return isMap(item) ? item : undefined;
}

/** Action item `index` of an automation (IR action index), when it is a mapping. */
export function actionNode(a: AutomationNode, index: number): YAMLMap | undefined {
  const item = listItems(a.map, a.style.actionsKey)[index];
  return isMap(item) ? item : undefined;
}

function toNode(value: EditValue): Node {
  return isNode(value) ? value : new Scalar(value);
}

/**
 * A double-quoted string scalar. Use it for values a YAML 1.1 reader would not keep as a
 * string when plain, such as `"on"`, `"off"` and `"00:01:00"`.
 */
export function quoted(value: string): Scalar<string> {
  const scalar = new Scalar(value);
  scalar.type = Scalar.QUOTE_DOUBLE;
  return scalar;
}

/** A block mapping node with the entries in the given order. */
export function mappingNode(entries: ReadonlyArray<readonly [string, EditValue]>): YAMLMap {
  const map = new YAMLMap();
  for (const [key, value] of entries) map.items.push(new Pair(new Scalar(key), toNode(value)));
  return map;
}

/** A block sequence node with the given items. */
export function sequenceNode(items: readonly EditValue[]): YAMLSeq {
  const seq = new YAMLSeq();
  for (const item of items) seq.items.push(toNode(item));
  return seq;
}

function findPairIndex(map: YAMLMap, key: string): number {
  return map.items.findIndex((p) => isPair(p) && isScalar(p.key) && p.key.value === key);
}

/**
 * Replaces the value of an existing scalar entry in place, so its quoting style and its
 * comments stay as written. Returns false when the key is absent or its value is not a scalar.
 */
export function replaceScalar(map: YAMLMap, key: string, value: string | number | boolean): boolean {
  const node = map.get(key, true);
  if (!isScalar(node)) return false;
  node.value = value;
  return true;
}

export interface InsertOptions {
  /**
   * Insert the new entry right after the last of these keys that is present. When none is
   * present, or the option is absent, the entry goes at the end of the mapping.
   */
  after?: readonly string[];
}

/** Adds a new entry. Returns false, changing nothing, when the key already exists. */
export function addMappingKey(map: YAMLMap, key: string, value: EditValue, options: InsertOptions = {}): boolean {
  if (findPairIndex(map, key) >= 0) return false;
  let position = map.items.length;
  if (options.after !== undefined) {
    const anchors = options.after.map((k) => findPairIndex(map, k)).filter((i) => i >= 0);
    if (anchors.length > 0) position = Math.max(...anchors) + 1;
  }
  map.items.splice(position, 0, new Pair(new Scalar(key), toNode(value)));
  return true;
}

/**
 * Sets a mapping key. An existing scalar receiving a primitive is replaced in place
 * (`replaceScalar`); another existing value is replaced by the new node, which takes over
 * the old value's comments; a missing key is added (`addMappingKey`).
 */
export function setMappingKey(map: YAMLMap, key: string, value: EditValue, options: InsertOptions = {}): void {
  const index = findPairIndex(map, key);
  if (index < 0) {
    addMappingKey(map, key, value, options);
    return;
  }
  if (!isNode(value) && replaceScalar(map, key, value)) return;
  const pair = map.items[index];
  if (pair === undefined) return;
  const node = toNode(value);
  const old = pair.value;
  if (isNode(old)) {
    const carried = collectComments(old);
    if (carried.length > 0) node.comment = joinComments(node.comment, carried.join("\n"));
  }
  pair.value = node;
}

/** Adds a key to a trigger node. Same contract as `addMappingKey`. */
export function addTriggerKey(trigger: YAMLMap, key: string, value: EditValue): boolean {
  return addMappingKey(trigger, key, value);
}

function joinComments(first: string | null | undefined, second: string | null | undefined): string | undefined {
  const parts = [first, second].filter((c): c is string => typeof c === "string" && c.length > 0);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

/** Every comment in a node and its children, in document order. */
function collectComments(node: unknown): string[] {
  const out: string[] = [];
  const visitNode = (n: unknown): void => {
    if (isPair(n)) {
      visitNode(n.key);
      visitNode(n.value);
      return;
    }
    if (!isNode(n)) return;
    if (n.commentBefore) out.push(n.commentBefore);
    if (isMap(n) || isSeq(n)) for (const item of n.items) visitNode(item);
    if (n.comment) out.push(n.comment);
  };
  visitNode(node);
  return out;
}

function stripComments(node: unknown): void {
  if (isPair(node)) {
    stripComments(node.key);
    stripComments(node.value);
    return;
  }
  if (!isNode(node)) return;
  node.commentBefore = undefined;
  node.comment = undefined;
  if (isMap(node) || isSeq(node)) for (const item of node.items) stripComments(item);
}

export interface RemoveOptions {
  /**
   * true (default): the comments of the removed items are moved in front of the next
   * remaining item, or to the end of the sequence when none follows, so no comment is lost
   * (Requirement 6.2). false: the comments stay on the removed nodes, for a caller that
   * re-inserts those nodes elsewhere.
   */
  detachComments?: boolean;
}

/** Removes `count` items starting at `start` and returns them. */
export function removeSequenceItems(seq: YAMLSeq, start: number, count: number, options: RemoveOptions = {}): unknown[] {
  const removed = seq.items.splice(start, count);
  if (options.detachComments === false) return removed;
  const comments = removed.flatMap(collectComments);
  removed.forEach(stripComments);
  if (comments.length === 0) return removed;
  const moved = comments.join("\n");
  const next = seq.items[start];
  if (isNode(next)) next.commentBefore = joinComments(moved, next.commentBefore);
  else seq.comment = joinComments(seq.comment, moved);
  return removed;
}

/** Appends one item at the end of a sequence. */
export function appendSequenceItem(seq: YAMLSeq, item: EditValue): void {
  seq.items.push(toNode(item));
}

/**
 * Loads `yaml`, runs `edit` on the Document and serialises it (Requirement 6.1).
 * `edit` gets a fresh EditableYaml and returns any value; it reports its own expected
 * outcomes through that value. The try/catch here is the only one in `src/fix/`
 * (Requirement 6.6): it sits directly around the `yaml` Document edit and serialise calls.
 */
export function editYaml<T>(yaml: string, edit: (e: EditableYaml) => T): EditYamlResult<T> {
  const e = loadEditable(yaml);
  const firstError = e.doc.errors[0];
  if (firstError !== undefined) {
    return { ok: false, error: internalError(`the YAML has syntax errors and cannot be edited: ${firstError.message}`) };
  }
  try {
    const value = edit(e);
    const text = e.doc.toString(TO_STRING_OPTIONS);
    return { ok: true, text, value };
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, error: internalError(`YAML edit or serialisation failed: ${detail}`) };
  }
}
