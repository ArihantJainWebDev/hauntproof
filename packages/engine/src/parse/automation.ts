import { isScalar } from "yaml";
import type { Document, LineCounter, Node } from "yaml";
import type {
  Action,
  Automation,
  AutomationMode,
  Condition,
  Diagnostic,
  Opaque,
  SourceRange,
  Stub,
  Trigger,
} from "../types";
import { mapAction } from "./actions";
import { dedupeAutomationIds, deriveAutomationId } from "./automationId";
import type { IdCarrier } from "./automationId";
import { mapConditions } from "./conditions";
import type { ParseCtx } from "./context";
import { warn } from "./diagnostics";
import type { RawAutomation, RawList } from "./normalise";
import { toSourceRange } from "./range";
import type { Path } from "./schema";
import { isStub, stubbedOpaque } from "./stubs";
import { mapTrigger } from "./triggers";

/** Req 8.16. */
export const REASON_BLUEPRINT = "blueprint automation, not expanded";
/** Req 8.8. */
export const REASON_MODE_APPROXIMATED = "mode approximated as single";

/** What assembly needs to read values and resolve ranges from the YAML document. */
export interface AssembleEnv {
  doc: Document.Parsed;
  lineCounter: LineCounter;
}

/**
 * One assembled automation plus the bookkeeping the id post-pass needs. `automation` is the
 * IR value; the other fields never reach the IR.
 */
export interface AssembledAutomation {
  automation: Automation;
  /** True when `automation.id` was derived (`automation-<n>`), so it may be renamed. */
  derived: boolean;
  /** This automation's CoverageItems are `ctx.unsupported[unsupportedStart, unsupportedEnd)`. */
  unsupportedStart: number;
  unsupportedEnd: number;
}

function scalarValue(node: Node | null | undefined): unknown {
  return isScalar(node) ? node.value : undefined;
}

/** Adds an Opaque node and its CoverageItem (Req 9.3). */
function opaqueNode(reason: string, range: SourceRange | undefined, ctx: ParseCtx, automationId: string): Opaque {
  const opaque: Opaque = { kind: "opaque", reason };
  if (range !== undefined) opaque.range = range;
  ctx.unsupported.push({ automationId, reason, ...(range !== undefined ? { range } : {}) });
  return opaque;
}

function stubOpaqueNode(stub: Stub, range: SourceRange | undefined, ctx: ParseCtx, automationId: string): Opaque {
  return opaqueNode(stubbedOpaque(stub).reason, range ?? stub.range, ctx, automationId);
}

/** The key (modern or legacy) the automation actually used for a list slot. */
function listKey(raw: RawAutomation, modern: string, legacy: string): string {
  return raw.node.has(modern) ? modern : legacy;
}

/**
 * Maps one list slot. A whole-value Stub gives one Opaque `value stubbed (<tag>)` (Req 4.11).
 * A slot that is neither list nor mapping (normally rejected by the schema step) gives one
 * Opaque so that nothing is dropped silently.
 */
function mapSlot<T>(
  list: RawList | undefined,
  label: string,
  ctx: ParseCtx,
  automationId: string,
  env: AssembleEnv,
  mapItems: (items: Extract<RawList, { kind: "items" }>["items"]) => T[],
): Array<T | Opaque> {
  if (list === undefined) return [];
  const range = toSourceRange(list.node?.range, env.lineCounter);
  if (list.kind === "stub") return [stubOpaqueNode(list.stub, range, ctx, automationId)];
  if (list.kind === "invalid") return [opaqueNode(`invalid ${label} value`, range, ctx, automationId)];
  return mapItems(list.items);
}

function readMode(
  raw: RawAutomation,
  id: string,
  ctx: ParseCtx,
  env: AssembleEnv,
): { mode: AutomationMode; approximated: boolean } {
  const node = raw.mode;
  if (node === undefined || node === null) return { mode: "single", approximated: false };
  const value = scalarValue(node);
  const range = toSourceRange(node.range, env.lineCounter);
  if (isStub(value)) {
    ctx.diagnostics.push(
      warn(`mode was stubbed (${value.tag}) and defaulted to single`, {
        ...((value.range ?? range) ? { range: (value.range ?? range) as SourceRange } : {}),
      }),
    );
    return { mode: "single", approximated: false };
  }
  if (value === "single" || value === "restart") return { mode: value, approximated: false };
  if (value === "queued" || value === "parallel") {
    ctx.diagnostics.push(
      warn(`mode "${value}" is approximated as single`, { ...(range ? { range } : {}) }),
    );
    ctx.unsupported.push({
      automationId: id,
      reason: REASON_MODE_APPROXIMATED,
      ...(range ? { range } : {}),
    });
    return { mode: value, approximated: true };
  }
  ctx.diagnostics.push(
    warn(`unrecognised mode ${JSON.stringify(value)}, defaulted to single`, { ...(range ? { range } : {}) }),
  );
  return { mode: "single", approximated: false };
}

/**
 * Builds one `Automation` from a normalised mapping (Req 8.7-8.12, 8.16, 4.9-4.11).
 *
 * `position` is the automation's 1-based position in the automation list (used for the
 * derived id `automation-<n>`). `basePath` is its path in the YAML document, e.g. `[2]`, used
 * for Diagnostic paths and ranges. Mapper Diagnostics and CoverageItems go to `ctx`. The id
 * is not de-duplicated here: call `finalizeAutomationIds` once over all results.
 * A `use_blueprint` automation is never expanded: it gets one Opaque trigger, no conditions
 * and no actions, and one CoverageItem.
 */
export function assembleAutomation(
  raw: RawAutomation,
  position: number,
  basePath: Path,
  ctx: ParseCtx,
  env: AssembleEnv,
): AssembledAutomation {
  const unsupportedStart = ctx.unsupported.length;

  const idValue = scalarValue(raw.id);
  const id = deriveAutomationId(idValue, position);
  const derived = idValue === undefined || idValue === null || isStub(idValue);

  const aliasValue = scalarValue(raw.alias);
  const alias =
    typeof aliasValue === "string" || typeof aliasValue === "number" || typeof aliasValue === "boolean"
      ? String(aliasValue)
      : undefined;

  const automation: Automation = { id, mode: "single", triggers: [], conditions: [], actions: [] };
  if (alias !== undefined) automation.alias = alias;
  if (raw.range !== undefined) automation.range = raw.range;

  if (raw.node.has("use_blueprint")) {
    automation.triggers = [opaqueNode(REASON_BLUEPRINT, raw.range, ctx, id)];
  } else {
    const triggersKey = listKey(raw, "triggers", "trigger");
    const conditionsKey = listKey(raw, "conditions", "condition");
    const actionsKey = listKey(raw, "actions", "action");

    automation.triggers = mapSlot<Trigger>(raw.triggers, "triggers", ctx, id, env, (items) =>
      items.map((item, i) => mapTrigger(item, ctx, id, [...basePath, triggersKey, i], env)),
    );
    automation.conditions = mapSlot<Condition>(raw.conditions, "conditions", ctx, id, env, (items) =>
      mapConditions(items, ctx, id, env, [...basePath, conditionsKey]),
    );
    automation.actions = mapSlot<Action>(raw.actions, "actions", ctx, id, env, (items) =>
      items.map((item) => mapAction(item, env, ctx, id)),
    );
    if (raw.actions?.kind === "stub") {
      const range = toSourceRange(raw.actions.node.range, env.lineCounter);
      ctx.diagnostics.push(
        warn(`actions treated as a no-op: ${stubbedOpaque(raw.actions.stub).reason}`, {
          ...(range ? { range } : {}),
        }),
      );
    }

    const { mode, approximated } = readMode(raw, id, ctx, env);
    automation.mode = mode;
    if (approximated) automation.modeApproximated = true;
  }

  return { automation, derived, unsupportedStart, unsupportedEnd: ctx.unsupported.length };
}

/**
 * Req 4.10: a Stub list item (e.g. `- !include a.yaml`) becomes one Automation with a single
 * Opaque `value stubbed (<tag>)` in each of `triggers`, `conditions` and `actions`,
 * `mode: "single"`, and the id `automation-<position>`.
 */
export function assembleStubAutomation(stub: Stub, position: number, ctx: ParseCtx): AssembledAutomation {
  const unsupportedStart = ctx.unsupported.length;
  const id = deriveAutomationId(undefined, position);
  const automation: Automation = {
    id,
    mode: "single",
    triggers: [stubOpaqueNode(stub, undefined, ctx, id)],
    conditions: [stubOpaqueNode(stub, undefined, ctx, id)],
    actions: [stubOpaqueNode(stub, undefined, ctx, id)],
  };
  if (stub.range !== undefined) automation.range = stub.range;
  return { automation, derived: true, unsupportedStart, unsupportedEnd: ctx.unsupported.length };
}

/**
 * Req 8.15: runs `dedupeAutomationIds` over the assembled automations (in list order),
 * writes the resulting ids back to the `Automation` values, and rewrites the `automationId`
 * of each renamed automation's CoverageItems so they match the final id.
 * Returns the rename warnings. Mutates the automations and `ctx.unsupported` items.
 */
export function finalizeAutomationIds(assembled: readonly AssembledAutomation[], ctx: ParseCtx): Diagnostic[] {
  const carriers: IdCarrier[] = assembled.map((a) => ({
    id: a.automation.id,
    derived: a.derived,
    ...(a.automation.range !== undefined ? { range: a.automation.range } : {}),
  }));
  const diagnostics = dedupeAutomationIds(carriers);
  assembled.forEach((a, i) => {
    const newId = carriers[i]?.id;
    if (newId === undefined || newId === a.automation.id) return;
    const oldId = a.automation.id;
    a.automation.id = newId;
    for (let k = a.unsupportedStart; k < a.unsupportedEnd; k += 1) {
      const item = ctx.unsupported[k];
      if (item !== undefined && item.automationId === oldId) item.automationId = newId;
    }
  });
  return diagnostics;
}
