/**
 * Action semantics for the temporal simulator (M2): service actions, `delay` and
 * opaque actions.
 * Source: .kiro/specs/temporal-simulator/design.md, "Running actions" and the
 * register rows R-18, R-25 and R-28.
 *
 * - R-28 (inferred, not verified against HA by this module): the service's domain
 *   decides the target value. For `light`, `switch` and `input_boolean`:
 *   `turn_on` gives `on`, `turn_off` gives `off`, `toggle` gives `off` when the
 *   current state is `on` and `on` otherwise. For `lock`: `lock` gives `locked`,
 *   `unlock` gives `unlocked`. The entity's own domain is not consulted.
 *   Brightness is not modelled. Any other service is unsupported: it produces a
 *   `unsupported_service` warning and no write (Requirement 8.6).
 * - R-18 (verified, HA source): a `delay` of 0 neither waits nor yields; the run
 *   continues to its next action. A `delay` greater than 0 yields until
 *   `now + duration`; the caller schedules that timer.
 * - R-25 (design decision): an opaque action is a no-op that produces an
 *   `opaque_action_skipped` warning; the run continues.
 *
 * This module only computes what an action asks for. Applying writes
 * (`commitWrite`, R-03, R-29), scheduling the delay timer and recording warnings
 * belong to `advanceRun` in sim/simulator.ts, which runs a run's actions inline up
 * to its first non-zero `delay` (assumption A-ORD-2).
 *
 * Pure: reads state through the supplied getter only, writes nothing. No DOM, no
 * network, no clock, no randomness, no exception handling.
 */

import type { Action, DelayAction, Opaque, ServiceAction, TimeMs } from "../types";
import { effectiveWaitMs } from "./duration";
import type { SimWarning, WriteIntent } from "./types";

/** What an action needs from the simulator at the moment it executes. */
export interface ActionContext {
  /** Current virtual time. Used for warning times and the delay target. */
  now: TimeMs;
  /** Id of the automation whose run executes the action. */
  automationId: string;
  /** Current state of an entity, or `undefined` when the store has never seen it. */
  getState(entityId: string): string | undefined;
}

/** Result of a service action: writes in `entityIds` order, or a warning and no write. */
export type ServiceStep =
  | { kind: "writes"; writes: WriteIntent[] }
  | { kind: "warning"; warning: SimWarning };

/**
 * Result of one action as seen by `advanceRun`. `warning` covers both an
 * unsupported service and a skipped opaque action.
 */
export type ActionStep =
  | ServiceStep
  /** Yield point: the run waits for a delay timer at `until` (R-18). */
  | { kind: "delay"; until: TimeMs }
  /** A zero `delay`: no timer, no yield; the run goes on to its next action (R-18). */
  | { kind: "continue" };

/** Domains whose `turn_on`, `turn_off` and `toggle` services are simulated (R-28). */
const ON_OFF_DOMAINS: ReadonlySet<string> = new Set(["light", "switch", "input_boolean"]);

/**
 * Target state for a service applied to an entity whose current state is
 * `current` (R-28). Returns `undefined` for an unsupported service.
 */
export function serviceTargetState(service: string, current: string | undefined): string | undefined {
  const dot = service.indexOf(".");
  if (dot <= 0 || dot === service.length - 1) return undefined;
  const domain = service.slice(0, dot);
  const name = service.slice(dot + 1);
  if (ON_OFF_DOMAINS.has(domain)) {
    if (name === "turn_on") return "on";
    if (name === "turn_off") return "off";
    if (name === "toggle") return current === "on" ? "off" : "on";
    return undefined;
  }
  if (domain === "lock") {
    if (name === "lock") return "locked";
    if (name === "unlock") return "unlocked";
    return undefined;
  }
  return undefined;
}

/**
 * Write intents for one service action, one per entity in `entityIds` order (R-28).
 *
 * Each intent sees the intents before it in the same action, matching the
 * simulator committing writes one by one (assumption A-ORD (a)). This only matters
 * for `toggle` when an entity id appears twice, which the parser never produces.
 *
 * An unsupported service returns a `unsupported_service` warning and no write
 * (Requirement 8.6). Intents whose state equals the current one are still
 * returned; `commitWrite` drops them as no-change writes (R-03).
 */
export function resolveServiceAction(action: ServiceAction, ctx: ActionContext): ServiceStep {
  if (serviceTargetState(action.service, undefined) === undefined) {
    return {
      kind: "warning",
      warning: {
        code: "unsupported_service",
        automationId: ctx.automationId,
        detail: `unsupported service ${action.service}: no state change`,
        time: ctx.now,
      },
    };
  }
  const pending = new Map<string, string>();
  const writes: WriteIntent[] = [];
  for (const entityId of action.entityIds) {
    const current = pending.has(entityId) ? pending.get(entityId) : ctx.getState(entityId);
    // Supported services give a state for every current value (checked above).
    const state = serviceTargetState(action.service, current) as string;
    pending.set(entityId, state);
    writes.push({ entityId, state });
  }
  return { kind: "writes", writes };
}

/** Time at which a `delay` resumes its run: `now + duration`, for a duration greater than 0 (R-18). */
export function delayUntil(action: DelayAction, now: TimeMs): TimeMs {
  return now + action.duration;
}

/** Warning for a skipped opaque action (R-25). The run continues after it. */
export function opaqueActionWarning(action: Opaque, ctx: ActionContext): SimWarning {
  return {
    code: "opaque_action_skipped",
    automationId: ctx.automationId,
    detail: `opaque action skipped: ${action.reason}`,
    time: ctx.now,
  };
}

/** What one action asks the run to do (R-18, R-25, R-28). */
export function stepAction(action: Action, ctx: ActionContext): ActionStep {
  switch (action.kind) {
    case "service":
      return resolveServiceAction(action, ctx);
    case "delay": {
      const waitMs = effectiveWaitMs(action.duration);
      return waitMs === undefined ? { kind: "continue" } : { kind: "delay", until: delayUntil(action, ctx.now) };
    }
    case "opaque":
      return { kind: "warning", warning: opaqueActionWarning(action, ctx) };
  }
}
