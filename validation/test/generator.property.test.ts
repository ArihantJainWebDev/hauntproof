// Property test for Generator single-source equality (task 3.5).
// Feature: ha-agreement, Property 6: Generator single-source equality
// **Validates: Requirements 6.11**
import { parseAutomations, type AmbientLevel, type EnvCommand } from "@hauntproof/engine";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parse, type ScalarTag } from "yaml";
import { toServiceCalls } from "../src/commandMapping.mjs";
import { renderHaConfig } from "../src/haConfig.mjs";
import { validateScenarioJson } from "../src/scenario.mjs";
import type { ScenarioDefinition, Stimulus } from "../src/scenario.mjs";
import { buildSimParams, type HauntproofParameters } from "../src/simParams";
import { helperByRole, scenarioVariantArb } from "./helpers/arbitraries";
import { fcConfig, logSeed } from "./helpers/fc";

const NAME = "Feature: ha-agreement, Property 6: Generator single-source equality";

// The P0 definitions and their generated variants live in helpers/arbitraries.ts (shared with task 6.3).
const defArb = scenarioVariantArb;

// ---------- HA config parsing ----------

/** HA's `!include <file>` tag, resolved to a marker object so `yaml` can parse the config. */
const includeTag: ScalarTag = {
  tag: "!include",
  resolve: (file: string) => ({ include: file }),
};

type HelperBlock = Record<string, { initial: unknown }>;
interface ParsedConfig {
  input_boolean?: HelperBlock;
  input_number?: HelperBlock;
  [key: string]: unknown;
}
interface ParsedReporter {
  triggers: Array<{ entity_id: string }>;
  actions: Array<{
    delay?: { seconds?: number; milliseconds?: number };
    action?: string;
    target?: { entity_id: string };
    data?: { value: string };
  }>;
}

function objectId(entityId: string): string {
  return entityId.slice(entityId.indexOf(".") + 1);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function simParams(def: ScenarioDefinition): HauntproofParameters {
  const r = buildSimParams(def);
  if (!r.ok) throw new Error(`buildSimParams(${def.json.id}) failed: ${JSON.stringify(r.error)}`);
  return r.hp;
}

/** Stimuli, SetAmbient level and window end recovered from an EnvCommand list (cumulative Advance offsets). */
function recover(
  hp: HauntproofParameters,
): { stimuli: Stimulus[]; endMs: number; ambientLevel: AmbientLevel | undefined } {
  const stimuli: Stimulus[] = [];
  let t = 0;
  let ambientLevel: AmbientLevel | undefined;
  for (const c of hp.commands as EnvCommand[]) {
    switch (c.kind) {
      case "Advance":
        if (typeof c.deltaMs !== "number") throw new Error(`unexpected Advance ${String(c.deltaMs)}`);
        t += c.deltaMs;
        break;
      case "Motion": {
        const area = hp.layout.areas.find((a) => a.id === c.area);
        const entityId = area?.motionSensors[0];
        if (entityId === undefined) throw new Error(`Motion on area ${c.area} without a motion sensor`);
        stimuli.push({ atMs: t, action: c.on ? "input_boolean.turn_on" : "input_boolean.turn_off", entityId });
        break;
      }
      case "Door":
        stimuli.push({
          atMs: t,
          action: c.open ? "input_boolean.turn_on" : "input_boolean.turn_off",
          entityId: c.entityId,
        });
        break;
      case "SetAmbient":
        expect(t).toBe(0);
        expect(stimuli).toEqual([]);
        ambientLevel = c.level;
        break;
      default:
        throw new Error(`unexpected command ${JSON.stringify(c)}`);
    }
  }
  return { stimuli, endMs: t, ambientLevel };
}

// ---------- property ----------

describe("Generator: single-source equality", () => {
  it(NAME, () => {
    logSeed(NAME);
    fc.assert(
      fc.property(defArb, (def) => {
        // The variant is a valid Scenario_Definition.
        expect(validateScenarioJson(def.json, def.json.id)).toBeNull();

        const hp = simParams(def);
        const rendered = renderHaConfig(def);
        if (!rendered.ok) throw new Error(`renderHaConfig failed: ${JSON.stringify(rendered.error)}`);
        const cfg = rendered.config;

        // Scenario_Automations bytes identical on both sides.
        expect(cfg.automationsYaml).toBe(def.automationsYaml);
        expect(hp.ir).toEqual(parseAutomations(cfg.automationsYaml));

        // Helper initial values: HA configuration.yaml ↔ initialStates, for exactly the declared Helpers.
        const conf = parse(cfg.configurationYaml, { customTags: [includeTag] }) as ParsedConfig;
        const haIds = [
          ...Object.keys(conf.input_boolean ?? {}).map((k) => `input_boolean.${k}`),
          ...Object.keys(conf.input_number ?? {}).map((k) => `input_number.${k}`),
        ].sort();
        expect(haIds).toEqual(Object.keys(hp.initialStates).sort());
        for (const [entityId, hpInitial] of Object.entries(hp.initialStates)) {
          const domain = entityId.slice(0, entityId.indexOf("."));
          const block = domain === "input_boolean" ? conf.input_boolean : conf.input_number;
          const haInitial = block?.[objectId(entityId)]?.initial;
          if (domain === "input_boolean") {
            expect(haInitial === true ? "on" : haInitial === false ? "off" : haInitial).toBe(hpInitial);
          } else {
            expect(haInitial).toBe(Number(hpInitial));
          }
        }

        // Window end and stimuli recovered from the EnvCommand list equal the Stimulus_Schedule,
        // and equal what the Driver would issue.
        const rec = recover(hp);
        expect(rec.stimuli).toEqual(def.json.schedule.stimuli);
        expect(rec.endMs).toBe(def.json.schedule.endMs);
        const driver = toServiceCalls(def);
        if (!driver.ok) throw new Error(`toServiceCalls failed: ${JSON.stringify(driver.error)}`);
        expect(driver.endMs).toBe(rec.endMs);
        expect(
          driver.calls.map((c) => ({ atMs: c.atMs, action: `${c.domain}.${c.service}`, entityId: c.entityId })),
        ).toEqual(rec.stimuli);

        const area = hp.layout.areas[0]!;
        if (!def.json.usesLux) {
          expect(cfg.sensorReporterYaml).toBeUndefined();
          expect(Object.keys(conf)).not.toContain("automation sensor_reporter");
          expect(rec.ambientLevel).toBeUndefined();
          return;
        }

        expect(conf["automation sensor_reporter"]).toEqual({ include: "sensor_reporter.yaml" });
        expect(cfg.sensorReporterYaml).toBeDefined();
        const reporters = parse(cfg.sensorReporterYaml!) as ParsedReporter[];
        expect(reporters).toHaveLength(1);
        const reporter = reporters[0]!;
        const light = area.lights[0]!;
        const luxSensor = area.luxSensors[0]!;
        const ambient = helperByRole(def.json.helpers, "ambient")!;

        // Sensor_Reporter delay ↔ assumptions.reportIntervalMs.
        const delay = reporter.actions.find((a) => a.delay !== undefined)?.delay;
        const delayMs = delay?.milliseconds ?? (delay?.seconds === undefined ? undefined : delay.seconds * 1000);
        expect(delayMs).toBe(hp.assumptions.reportIntervalMs);

        // Sensor_Reporter light contribution ↔ Layout contributionLux, on the same light and lux entities.
        expect(reporter.triggers.map((t) => t.entity_id).sort()).toEqual([light.entityId, ambient.entityId].sort());
        const setValue = reporter.actions.find((a) => a.action === "input_number.set_value");
        expect(setValue?.target?.entity_id).toBe(luxSensor);
        const m = new RegExp(`\\+ \\((\\S+) if is_state\\('${escapeRe(light.entityId)}', 'on'\\)`).exec(
          setValue?.data?.value ?? "",
        );
        expect(m).not.toBeNull();
        expect(Number(m![1])).toBe(light.contributionLux);

        // Ambient initial ↔ assumptions.ambientLux[level], level taken from the SetAmbient command.
        expect(rec.ambientLevel).toBe(def.json.params.ambientLevel);
        const level = rec.ambientLevel!;
        expect(conf.input_number?.[objectId(ambient.entityId)]?.initial).toBe(hp.assumptions.ambientLux[level]);
      }),
      fcConfig,
    );
  });
});
