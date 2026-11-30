import { describe, expect, it } from "vitest";
import type { Action, Automation, Condition, Trigger } from "../../src/index";
import { HOUSES, loadHouse, readHouseFile } from "./helpers/samples";

// Requirements 2.10, 2.12, 10.7, 13.12, 13.14.

const ISOLATED_ENTITY = "input_boolean.night_mode";
const DISTRACTOR_ID = "night-mode-sync";

// Opaque nodes carry no entity ids, so they contribute nothing.
function triggerEntities(trigger: Trigger): string[] {
  return trigger.kind === "opaque" ? [] : trigger.entityIds;
}

function conditionEntities(condition: Condition): string[] {
  switch (condition.kind) {
    case "state":
    case "numeric_state":
      return [condition.entityId];
    case "and":
    case "or":
    case "not":
      return condition.conditions.flatMap(conditionEntities);
    case "opaque":
      return [];
  }
}

function writtenEntities(action: Action): string[] {
  return action.kind === "service" ? action.entityIds : [];
}

function readEntities(automation: Automation): string[] {
  return [
    ...automation.triggers.flatMap(triggerEntities),
    ...automation.conditions.flatMap(conditionEntities),
  ];
}

function hasOpaqueCondition(condition: Condition): boolean {
  if (condition.kind === "opaque") return true;
  if (condition.kind === "and" || condition.kind === "or" || condition.kind === "not") {
    return condition.conditions.some(hasOpaqueCondition);
  }
  return false;
}

const GROUP_REF = /(?<![A-Za-z0-9_])group\.[A-Za-z0-9_]+/g;

/** Every `group.*` reference as `file:line: text`. */
function scanGroupRefs(file: string, text: string): string[] {
  const hits: string[] = [];
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(GROUP_REF)) {
      hits.push(`${file}:${index + 1}: ${match[0]}`);
    }
  });
  return hits;
}

describe("group scanner self-check", () => {
  it("flags a synthetic group reference with file and line", () => {
    const text = "- id: x\n  triggers:\n  entity_id: group.family\n";
    expect(scanGroupRefs("synthetic.yaml", text)).toEqual([
      "synthetic.yaml:3: group.family",
    ]);
  });

  it("does not flag person entities", () => {
    expect(scanGroupRefs("synthetic.yaml", "  entity_id: person.alex\n")).toEqual([]);
  });
});

describe.each(HOUSES)("isolation in %s", (house) => {
  const loaded = loadHouse(house);
  const automations = loaded.ir.automations;
  const others = automations.filter((a) => a.id !== DISTRACTOR_ID);

  it("has the distractor writing the isolated entity", () => {
    const distractor = automations.find((a) => a.id === DISTRACTOR_ID);
    expect(distractor).toBeDefined();
    expect(distractor!.actions.flatMap(writtenEntities)).toContain(ISOLATED_ENTITY);
    expect(distractor!.triggers.map((t) => t.kind)).toEqual(["opaque"]);
  });

  it("does not name the isolated entity in house.ears", () => {
    expect(loaded.houseEars).not.toContain(ISOLATED_ENTITY);
  });

  it("has no opaque trigger or condition outside the distractor that could hide a reference", () => {
    const hiding = others
      .filter(
        (a) =>
          a.triggers.some((t) => t.kind === "opaque") ||
          a.conditions.some(hasOpaqueCondition),
      )
      .map((a) => a.id);
    expect(hiding).toEqual([]);
  });

  it("is not read by any other automation's trigger or condition", () => {
    const readers = others
      .filter((a) => readEntities(a).includes(ISOLATED_ENTITY))
      .map((a) => a.id);
    expect(readers).toEqual([]);
  });

  it("is not written by any other automation", () => {
    const writers = others
      .filter((a) => a.actions.flatMap(writtenEntities).includes(ISOLATED_ENTITY))
      .map((a) => a.id);
    expect(writers).toEqual([]);
  });

  it.each(["automations.yaml", "house.ears"])("has no group.* reference in %s", (file) => {
    const hits = scanGroupRefs(`${house}/${file}`, readHouseFile(house, file));
    expect(hits, `group.* references found:\n${hits.join("\n")}`).toEqual([]);
  });
});
