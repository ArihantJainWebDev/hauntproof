/**
 * State store for the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, "Data Models > State store".
 *
 * - R-02 (HA behaviour not modelled here): attributes are not modelled, so every
 *   entry's `attributes` is always `{}`. A `state` trigger with neither `from` nor
 *   `to` therefore cannot fire on an attribute-only change.
 * - R-26 (assumption, not an HA fact): initial states default by domain.
 *   `initialStates` overrides the defaults.
 *
 * Initialisation emits no event and no trace step. Entity ids are inserted in
 * sorted order so iteration over the map is reproducible. The sort itself lives in
 * sim/ordering.ts, the only module under src/sim/ that sorts.
 *
 * Pure: no DOM, no network, no clock, no randomness, no exception handling.
 */

import type { Condition, IR, Layout, TimeMs } from "../types";
import { sortEntityIds } from "./ordering";
import type { EntityState } from "./types";

/** The simulator's state map: entity id to its current state. */
export type StateMap = Map<string, EntityState>;

/** Value used for every domain not listed in R-26. */
export const UNKNOWN_STATE = "unknown";

/** Domain defaults of assumption R-26. Domains not listed here default to `unknown`. */
const DOMAIN_DEFAULTS: ReadonlyMap<string, string> = new Map([
  ["light", "off"],
  ["switch", "off"],
  ["input_boolean", "off"],
  ["binary_sensor", "off"],
  ["lock", "unlocked"],
  ["person", "not_home"],
]);

/**
 * Default initial state for an entity, by the domain before the first `.`
 * (assumption R-26). An id without a `.` has no domain and gets `unknown`.
 */
export function defaultStateFor(entityId: string): string {
  const dot = entityId.indexOf(".");
  if (dot <= 0) return UNKNOWN_STATE;
  return DOMAIN_DEFAULTS.get(entityId.slice(0, dot)) ?? UNKNOWN_STATE;
}

function addConditionEntityIds(conditions: readonly Condition[], out: Set<string>): void {
  for (const c of conditions) {
    switch (c.kind) {
      case "state":
      case "numeric_state":
        out.add(c.entityId);
        break;
      case "and":
      case "or":
      case "not":
        addConditionEntityIds(c.conditions, out);
        break;
      case "opaque":
        break;
    }
  }
}

/**
 * Every entity id the store is initialised with: ids referenced by the IR
 * (triggers, conditions, service actions), every entity in the layout, and every
 * key of `initialStates`. Unique and sorted (via sim/ordering.ts).
 */
export function collectEntityIds(
  ir: IR,
  layout?: Layout,
  initialStates?: Readonly<Record<string, string>>,
): string[] {
  const ids = new Set<string>();
  for (const automation of ir.automations) {
    for (const t of automation.triggers) {
      if (t.kind === "state" || t.kind === "numeric_state") {
        for (const id of t.entityIds) ids.add(id);
      }
    }
    addConditionEntityIds(automation.conditions, ids);
    for (const a of automation.actions) {
      if (a.kind === "service") {
        for (const id of a.entityIds) ids.add(id);
      }
    }
  }
  if (layout !== undefined) {
    for (const area of layout.areas) {
      for (const light of area.lights) ids.add(light.entityId);
      for (const id of area.luxSensors) ids.add(id);
      for (const id of area.motionSensors) ids.add(id);
      for (const id of area.doors) ids.add(id);
    }
  }
  if (initialStates !== undefined) {
    for (const id of Object.keys(initialStates)) ids.add(id);
  }
  return sortEntityIds([...ids]);
}

/** A fresh entry. Attributes are always empty (R-02). */
function makeEntry(state: string, lastChanged: TimeMs): EntityState {
  return { state, attributes: {}, lastChanged };
}

/**
 * Build the initial state map at t = 0. Each collected entity gets its
 * `initialStates` value if one is given (own property), otherwise the R-26
 * domain default. Emits no event and no trace step: the caller adds nothing to
 * the trace and queues nothing for these entries.
 */
export function createStateStore(
  ir: IR,
  layout?: Layout,
  initialStates?: Readonly<Record<string, string>>,
): StateMap {
  const overrides = new Map<string, string>(
    initialStates === undefined ? [] : Object.entries(initialStates),
  );
  const store: StateMap = new Map();
  for (const id of collectEntityIds(ir, layout, initialStates)) {
    store.set(id, makeEntry(overrides.get(id) ?? defaultStateFor(id), 0));
  }
  return store;
}

/** Current state string of an entity, or `undefined` when the entity is absent. */
export function readState(store: StateMap, entityId: string): string | undefined {
  return store.get(entityId)?.state;
}

/**
 * Write a state into the map at virtual time `now`, keeping attributes empty (R-02).
 * Returns the previous state, or `null` when the entity was absent (R-29).
 * This only updates the map. Deciding whether a write is a change (R-03), tracing
 * it and queueing its StateChanged belong to `commitWrite` in sim/simulator.ts.
 */
export function setEntityState(
  store: StateMap,
  entityId: string,
  state: string,
  now: TimeMs,
): string | null {
  const old = store.get(entityId)?.state ?? null;
  store.set(entityId, makeEntry(state, now));
  return old;
}
