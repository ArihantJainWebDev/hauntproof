/**
 * Valid command targets for a layout and IR (X-11; Requirement 2.2, 2.5).
 *
 * Every list is in Layout or IR order with each value once, so command generation is
 * deterministic for given inputs.
 */

import type { Condition, IR, Layout } from "../types";

export interface CommandTargets {
  /** Areas with at least one motion sensor. */
  motionAreas: string[];
  /** Areas with at least one lux sensor. */
  ambientAreas: string[];
  doors: string[];
  lights: string[];
  /** Names of the `person.<name>` entities the IR references. */
  persons: string[];
  /** Opaque triggers, in IR order. */
  opaque: Array<{ automationId: string; triggerIndex: number }>;
}

const PERSON_PREFIX = "person.";

function pushUnique(list: string[], seen: Set<string>, value: string): void {
  if (seen.has(value)) return;
  seen.add(value);
  list.push(value);
}

function conditionEntities(conditions: readonly Condition[], out: (id: string) => void): void {
  for (const c of conditions) {
    switch (c.kind) {
      case "state":
      case "numeric_state":
        out(c.entityId);
        break;
      case "and":
      case "or":
      case "not":
        conditionEntities(c.conditions, out);
        break;
      case "opaque":
        break;
    }
  }
}

export function commandTargets(ir: IR, layout: Layout): CommandTargets {
  const motionAreas: string[] = [];
  const ambientAreas: string[] = [];
  const doors: string[] = [];
  const lights: string[] = [];
  const seenMotion = new Set<string>();
  const seenAmbient = new Set<string>();
  const seenDoors = new Set<string>();
  const seenLights = new Set<string>();
  for (const area of layout.areas) {
    if (area.motionSensors.length > 0) pushUnique(motionAreas, seenMotion, area.id);
    if (area.luxSensors.length > 0) pushUnique(ambientAreas, seenAmbient, area.id);
    for (const door of area.doors) pushUnique(doors, seenDoors, door);
    for (const light of area.lights) pushUnique(lights, seenLights, light.entityId);
  }

  const persons: string[] = [];
  const seenPersons = new Set<string>();
  const notePerson = (id: string): void => {
    if (id.startsWith(PERSON_PREFIX) && id.length > PERSON_PREFIX.length) {
      pushUnique(persons, seenPersons, id.slice(PERSON_PREFIX.length));
    }
  };
  const opaque: CommandTargets["opaque"] = [];
  for (const automation of ir.automations) {
    automation.triggers.forEach((t, triggerIndex) => {
      if (t.kind === "opaque") opaque.push({ automationId: automation.id, triggerIndex });
      else for (const id of t.entityIds) notePerson(id);
    });
    conditionEntities(automation.conditions, notePerson);
    for (const action of automation.actions) {
      if (action.kind === "service") for (const id of action.entityIds) notePerson(id);
    }
  }

  return { motionAreas, ambientAreas, doors, lights, persons, opaque };
}
