import type { Document, LineCounter } from "yaml";
import type { Action, DelayAction, Diagnostic, Opaque, ServiceAction, SourceRange } from "../types";
import type { ParseCtx } from "./context";
import { warn } from "./diagnostics";
import { checkEntityDomain, classifyService } from "./domains";
import { convertDuration } from "./durations";
import { classifyEnabled, enabledOpaqueReason } from "./enabled";
import { resolveEntityIds } from "./entities";
import type { RawItem } from "./normalise";
import { toSourceRange } from "./range";
import { isStub, stubbedOpaque } from "./stubs";
import { MAX_ALIAS_COUNT } from "./yamlDocument";

/** What the action mapper needs to read plain values and ranges from the YAML document. */
export interface ActionEnv {
  doc: Document;
  lineCounter: LineCounter;
}

/**
 * Keys any Home Assistant action may carry besides its type key. The value of `enabled` is
 * checked by `disabledAction` for service and delay actions.
 */
const ACTION_MODIFIER_KEYS: ReadonlySet<string> = new Set(["alias", "enabled", "continue_on_error", "metadata"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !isStub(v);
}

/** First Stub found in an entity_id value (a scalar Stub, or a Stub element of a list). */
function stubIn(value: unknown) {
  if (isStub(value)) return value;
  if (Array.isArray(value)) return value.find(isStub);
  return undefined;
}

/**
 * Records an unsupported action: an Opaque node, one CoverageItem (Req 9.3) and the
 * "treated as a no-op" warning (Req 9.5), plus any diagnostics the caller supplies.
 */
function opaqueAction(
  reason: string,
  range: SourceRange | undefined,
  ctx: ParseCtx,
  automationId: string,
  diagnostics: Diagnostic[] = [],
): Opaque {
  const opaque: Opaque = { kind: "opaque", reason };
  if (range !== undefined) opaque.range = range;
  return recordOpaque(opaque, ctx, automationId, diagnostics);
}

function recordOpaque(opaque: Opaque, ctx: ParseCtx, automationId: string, diagnostics: Diagnostic[] = []): Opaque {
  const item: { automationId: string; reason: string; range?: SourceRange } = {
    automationId,
    reason: opaque.reason,
  };
  if (opaque.range !== undefined) item.range = opaque.range;
  ctx.unsupported.push(item);
  ctx.diagnostics.push(...diagnostics);
  ctx.diagnostics.push(
    warn(`action treated as a no-op: ${opaque.reason}`, opaque.range !== undefined ? { range: opaque.range } : undefined),
  );
  return opaque;
}

/**
 * An Opaque node for a service or delay action whose `enabled` is not true-like (cv.boolean,
 * HA core e8ded26), or undefined when `enabled` is absent or true-like. A Stub `enabled`
 * gives the stubbed reason (Req 4.7). Called only where a modelled action would be returned.
 */
function disabledAction(
  data: Record<string, unknown>,
  range: SourceRange | undefined,
  ctx: ParseCtx,
  automationId: string,
): Opaque | undefined {
  if (!("enabled" in data)) return undefined;
  const e = classifyEnabled(data["enabled"]);
  if (e.kind === "on") return undefined;
  if (e.kind === "stub") return recordOpaque(stubbedOpaque(e.stub, range), ctx, automationId);
  return opaqueAction(enabledOpaqueReason("action", e.kind), range, ctx, automationId);
}

/**
 * Maps one normalised action item to a ServiceAction, a DelayAction or an Opaque node
 * (Req 8.5, 8.6, 9.x, 13.x, 14.x). Appends Diagnostics and CoverageItems to `ctx`.
 * Never evaluates templates and does not catch exceptions.
 */
export function mapAction(item: RawItem, env: ActionEnv, ctx: ParseCtx, automationId: string): Action {
  const range = toSourceRange((item.node as { range?: readonly number[] | null } | null)?.range, env.lineCounter);
  // The document already converted under the alias limit, so a sub-node cannot exceed it.
  const data: unknown = item.node ? item.node.toJS(env.doc, { maxAliasCount: MAX_ALIAS_COUNT }) : undefined;

  // Req 4.7: a Stub as the whole action.
  if (isStub(data)) return recordOpaque(stubbedOpaque(data, range), ctx, automationId);
  if (!isRecord(data)) return opaqueAction("unrecognised action: expected a mapping", range, ctx, automationId);

  // Fixed delay (Req 8.6).
  const hasService = item.typeKey !== undefined && item.typeKey in data;
  if (!hasService && "delay" in data) {
    const value = data["delay"];
    if (isStub(value)) return recordOpaque(stubbedOpaque(value, range), ctx, automationId);
    const result = convertDuration(value, range);
    if ("ms" in result) {
      const disabled = disabledAction(data, range, ctx, automationId);
      if (disabled) return disabled;
      const delay: DelayAction = { kind: "delay", duration: result.ms };
      if (range !== undefined) delay.range = range;
      return delay;
    }
    return opaqueAction(result.opaqueReason, range, ctx, automationId, result.diagnostic ? [result.diagnostic] : []);
  }

  if (!hasService) {
    // Home Assistant actions such as choose, if, repeat, wait_template, event, scene, stop,
    // variables, parallel and sequence are not supported. Name the type key, skipping the
    // keys that every action may carry.
    const keys = Object.keys(data);
    const first = keys.find((k) => !ACTION_MODIFIER_KEYS.has(k)) ?? keys[0];
    return opaqueAction(
      first !== undefined ? `unsupported action type: ${first}` : "unsupported action type: empty action",
      range,
      ctx,
      automationId,
    );
  }

  const serviceValue = data[item.typeKey as string];
  if (isStub(serviceValue)) return recordOpaque(stubbedOpaque(serviceValue, range), ctx, automationId);

  const classified = classifyService(serviceValue, range);
  if (classified.kind === "opaque") {
    return opaqueAction(classified.reason, range, ctx, automationId, classified.diagnostic ? [classified.diagnostic] : []);
  }

  // Req 4.7: a Stub in any entity_id source makes the whole action Opaque.
  const target = isRecord(data["target"]) ? data["target"] : {};
  const nested = isRecord(data["data"]) ? data["data"] : {};
  const stub = stubIn(target["entity_id"]) ?? stubIn(data["entity_id"]) ?? stubIn(nested["entity_id"]);
  if (stub !== undefined) return recordOpaque(stubbedOpaque(stub, range), ctx, automationId);

  const resolved = resolveEntityIds(data);
  if ("opaqueReason" in resolved) return opaqueAction(resolved.opaqueReason, range, ctx, automationId);

  for (const id of resolved.entityIds) {
    const d = checkEntityDomain(id, range);
    if (d) ctx.diagnostics.push(d);
  }
  const disabled = disabledAction(data, range, ctx, automationId);
  if (disabled) return disabled;
  const action: ServiceAction = {
    kind: "service",
    service: `${classified.domain}.${classified.service}`,
    entityIds: resolved.entityIds,
  };
  if (range !== undefined) action.range = range;
  return action;
}
