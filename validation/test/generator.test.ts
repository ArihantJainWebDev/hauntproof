// Unit tests for the Generator parts (task 3.4): renderHaConfig, the Command_Mapping and
// buildSimParams. Requirements: 3.1, 3.2, 3.3, 3.7, 4.1, 4.2, 4.4, 6.4–6.10, 6.15.
import { DEFAULT_ASSUMPTIONS } from "@hauntproof/engine";
import { describe, expect, it } from "vitest";
import { parse, type ScalarTag } from "yaml";
import { toEnvCommands, toServiceCalls, type EnvCommandShape } from "../src/commandMapping.mjs";
import { expectedAutomationIds, renderHaConfig, type GeneratedHaConfig } from "../src/haConfig.mjs";
import { loadScenario } from "../src/scenario.mjs";
import type { HelperDef, PhysicalParameters, Role, ScenarioDefinition, ScenarioJson } from "../src/scenario.mjs";
import { buildSimParams, type HauntproofParameters } from "../src/simParams";

const P0_IDS = ["s1", "s2-single", "s2-restart", "s3"] as const;

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

const defs = Object.fromEntries(P0_IDS.map((id) => [id, loadOk(id)])) as Record<
  (typeof P0_IDS)[number],
  ScenarioDefinition
>;

/** HA's `!include <file>` tag, resolved to a marker object so `yaml` can parse the config. */
const includeTag: ScalarTag = {
  tag: "!include",
  resolve: (file: string) => ({ include: file }),
};

function parseHa(text: string): unknown {
  return parse(text, { customTags: [includeTag] });
}

type HelperBlock = Record<string, { initial: unknown; min?: unknown; max?: unknown; step?: unknown }>;
interface ParsedConfig {
  input_boolean?: HelperBlock;
  input_number?: HelperBlock;
  [key: string]: unknown;
}

function objectId(entityId: string): string {
  return entityId.slice(entityId.indexOf(".") + 1);
}

function helper(def: ScenarioDefinition, role: Role): HelperDef {
  const h = def.json.helpers.find((x) => x.role === role);
  if (h === undefined) throw new Error(`${def.json.id} has no ${role} Helper`);
  return h;
}

function simParams(def: ScenarioDefinition): HauntproofParameters {
  const r = buildSimParams(def);
  if (!r.ok) throw new Error(`buildSimParams(${def.json.id}) failed: ${JSON.stringify(r.error)}`);
  return r.hp;
}

function haConfig(def: ScenarioDefinition): GeneratedHaConfig {
  const r = renderHaConfig(def);
  if (!r.ok) throw new Error(`renderHaConfig(${def.json.id}) failed: ${JSON.stringify(r.error)}`);
  return r.config;
}

/** S1 with its JSON fields replaced; the YAML and hash are left as loaded. */
function s1With(patch: (json: ScenarioJson) => ScenarioJson): ScenarioDefinition {
  return { ...defs.s1, json: patch(structuredClone(defs.s1.json)) };
}

function commands(def: ScenarioDefinition): EnvCommandShape[] {
  const r = toEnvCommands(def);
  if (!r.ok) throw new Error(`toEnvCommands(${def.json.id}) failed: ${JSON.stringify(r.error)}`);
  return r.commands;
}

describe("renderHaConfig: configuration.yaml", () => {
  it.each(P0_IDS)("%s defines exactly the declared Helpers with their initial values", (id) => {
    const def = defs[id];
    const cfg = parseHa(haConfig(def).configurationYaml) as ParsedConfig;

    const booleans = def.json.helpers.filter((h) => h.domain === "input_boolean");
    const numbers = def.json.helpers.filter((h) => h.domain === "input_number");

    expect(Object.keys(cfg.input_boolean ?? {}).sort()).toEqual(booleans.map((h) => objectId(h.entityId)).sort());
    expect(Object.keys(cfg.input_number ?? {}).sort()).toEqual(numbers.map((h) => objectId(h.entityId)).sort());
    if (numbers.length === 0) expect(cfg.input_number).toBeUndefined();

    for (const h of booleans) {
      expect(cfg.input_boolean?.[objectId(h.entityId)]?.initial).toBe(h.initial === "on");
    }
    for (const h of numbers) {
      const block = cfg.input_number?.[objectId(h.entityId)];
      expect(block?.initial).toBe(Number(h.initial));
      expect(block?.min).toBe(h.min);
      expect(block?.max).toBe(h.max);
      expect(block?.step).toBe(h.step);
    }
  });

  it("S1 input_number Helpers have bounds 0..1000", () => {
    const cfg = parseHa(haConfig(defs.s1).configurationYaml) as ParsedConfig;
    for (const name of ["living_ambient", "living_lux"]) {
      expect(cfg.input_number?.[name]?.min).toBe(0);
      expect(cfg.input_number?.[name]?.max).toBe(1000);
    }
  });

  it.each(P0_IDS)("%s has no default_config and includes automations.yaml", (id) => {
    const text = haConfig(defs[id]).configurationYaml;
    expect(text).not.toContain("default_config");
    const cfg = parseHa(text) as ParsedConfig;
    expect(Object.keys(cfg)).not.toContain("default_config");
    expect(cfg.automation).toEqual({ include: "automations.yaml" });
  });

  it.each(P0_IDS)("%s automationsYaml is def.automationsYaml unchanged", (id) => {
    const def = defs[id];
    expect(haConfig(def).automationsYaml).toBe(def.automationsYaml);
  });

  it.each(P0_IDS)("%s logger keeps default warning and logs setup, config and automation at info", (id) => {
    const cfg = parseHa(haConfig(defs[id]).configurationYaml) as ParsedConfig;
    expect(cfg.logger).toEqual({
      default: "warning",
      logs: {
        "homeassistant.setup": "info",
        "homeassistant.config": "info",
        "homeassistant.components.automation": "info",
      },
    });
  });
});

describe("expectedAutomationIds", () => {
  it.each(P0_IDS)("%s: the Scenario's automation ids, plus sensor_reporter only for lux Scenarios", (id) => {
    const def = defs[id];
    const fromYaml = (parseHa(def.automationsYaml) as { id: string }[]).map((a) => a.id);
    const expected = [...fromYaml, ...(def.json.usesLux ? ["sensor_reporter"] : [])].sort();
    expect(expectedAutomationIds(haConfig(def))).toEqual(expected);
  });
});

describe("renderHaConfig: Sensor_Reporter", () => {
  it("S1 has sensor_reporter.yaml with restart mode, both triggers, the report delay and the contribution", () => {
    const def = defs.s1;
    const out = haConfig(def);
    expect(out.sensorReporterYaml).toBeDefined();

    const parsed = parseHa(out.sensorReporterYaml ?? "") as Array<Record<string, unknown>>;
    expect(parsed).toHaveLength(1);
    const reporter = parsed[0] as {
      id: string;
      mode: string;
      triggers: Array<{ trigger: string; entity_id: string }>;
      actions: Array<Record<string, unknown>>;
    };
    expect(reporter.id).toBe("sensor_reporter");
    expect(reporter.mode).toBe("restart");
    expect(reporter.triggers).toEqual([
      { trigger: "state", entity_id: helper(def, "light").entityId },
      { trigger: "state", entity_id: helper(def, "ambient").entityId },
    ]);

    // 2 s delay, read from the definition and checked against the spec value.
    expect(def.json.params.reportIntervalMs).toBe(2000);
    expect(reporter.actions[0]).toEqual({ delay: { seconds: (def.json.params.reportIntervalMs ?? 0) / 1000 } });

    const setValue = reporter.actions[1] as {
      action: string;
      target: { entity_id: string };
      data: { value: string };
    };
    expect(setValue.action).toBe("input_number.set_value");
    expect(setValue.target.entity_id).toBe(helper(def, "lux").entityId);
    expect(def.json.params.lightContributionLux).toBe(350);
    expect(setValue.data.value).toContain("350");
    expect(setValue.data.value).toContain(helper(def, "ambient").entityId);
    expect(setValue.data.value).toContain(helper(def, "light").entityId);

    const cfg = parseHa(out.configurationYaml) as ParsedConfig;
    expect(cfg["automation sensor_reporter"]).toEqual({ include: "sensor_reporter.yaml" });
  });

  it.each(["s2-single", "s2-restart", "s3"] as const)("%s has no sensor_reporter.yaml and no include line", (id) => {
    const out = haConfig(defs[id]);
    expect(out.sensorReporterYaml).toBeUndefined();
    expect("sensorReporterYaml" in out).toBe(false);
    expect(out.configurationYaml).not.toContain("sensor_reporter");
  });

  it.each(P0_IDS)("%s Scenario_Automations never contain sensor_reporter", (id) => {
    expect(haConfig(defs[id]).automationsYaml).not.toContain("sensor_reporter");
    expect(defs[id].automationsYaml).not.toContain("sensor_reporter");
  });
});

describe("Command_Mapping: toEnvCommands", () => {
  it("S1 gives [SetAmbient dark, Motion on, Advance 30000]", () => {
    expect(commands(defs.s1)).toEqual([
      { kind: "SetAmbient", area: "living", level: "dark" },
      { kind: "Motion", area: "living", on: true },
      { kind: "Advance", deltaMs: 30000 },
    ]);
  });

  it.each(["s2-single", "s2-restart"] as const)(
    "%s gives [Motion on, Advance 3000, Motion off, Advance 4000, Motion on, Advance 13000]",
    (id) => {
      expect(commands(defs[id])).toEqual([
        { kind: "Motion", area: "living", on: true },
        { kind: "Advance", deltaMs: 3000 },
        { kind: "Motion", area: "living", on: false },
        { kind: "Advance", deltaMs: 4000 },
        { kind: "Motion", area: "living", on: true },
        { kind: "Advance", deltaMs: 13000 },
      ]);
    },
  );

  it("S3 gives [Door open, Advance 3000, Door closed, Advance 1000, Door open, Advance 8000]", () => {
    const door = helper(defs.s3, "door").entityId;
    expect(commands(defs.s3)).toEqual([
      { kind: "Door", entityId: door, open: true },
      { kind: "Advance", deltaMs: 3000 },
      { kind: "Door", entityId: door, open: false },
      { kind: "Advance", deltaMs: 1000 },
      { kind: "Door", entityId: door, open: true },
      { kind: "Advance", deltaMs: 8000 },
    ]);
  });

  it.each(P0_IDS)("%s cumulative offsets equal schedule atMs and the total equals schedule.endMs", (id) => {
    const def = defs[id];
    const { stimuli, endMs } = def.json.schedule;
    let t = 0;
    const stimulusTimes: number[] = [];
    const stimulusOn: boolean[] = [];
    for (const c of commands(def)) {
      if (c.kind === "Advance") t += c.deltaMs;
      else if (c.kind === "Motion") {
        stimulusTimes.push(t);
        stimulusOn.push(c.on);
      } else if (c.kind === "Door") {
        stimulusTimes.push(t);
        stimulusOn.push(c.open);
      } else {
        expect(t).toBe(0); // SetAmbient is synthesised at virtual time 0
      }
    }
    expect(stimulusTimes).toEqual(stimuli.map((s) => s.atMs));
    expect(stimulusOn).toEqual(stimuli.map((s) => s.action === "input_boolean.turn_on"));
    expect(t).toBe(endMs);
  });
});

describe("buildSimParams", () => {
  it("S1 layout places each Helper in its role list", () => {
    const def = defs.s1;
    expect(simParams(def).layout).toEqual({
      areas: [
        {
          id: "living",
          name: "living",
          lights: [{ entityId: helper(def, "light").entityId, contributionLux: def.json.params.lightContributionLux }],
          luxSensors: [helper(def, "lux").entityId],
          motionSensors: [helper(def, "motion").entityId],
          doors: [],
        },
      ],
    });
  });

  it.each(["s2-single", "s2-restart"] as const)("%s layout has the light (0 lx) and motion sensor only", (id) => {
    const def = defs[id];
    expect(simParams(def).layout).toEqual({
      areas: [
        {
          id: "living",
          name: "living",
          lights: [{ entityId: helper(def, "light").entityId, contributionLux: 0 }],
          luxSensors: [],
          motionSensors: [helper(def, "motion").entityId],
          doors: [],
        },
      ],
    });
  });

  it("S3 layout has only the door", () => {
    const def = defs.s3;
    expect(simParams(def).layout).toEqual({
      areas: [
        { id: "living", name: "living", lights: [], luxSensors: [], motionSensors: [], doors: [helper(def, "door").entityId] },
      ],
    });
  });

  it.each(P0_IDS)("%s initialStates hold every Helper's initial", (id) => {
    const def = defs[id];
    expect(simParams(def).initialStates).toEqual(
      Object.fromEntries(def.json.helpers.map((h) => [h.entityId, h.initial])),
    );
  });

  it("S3 initialStates include the alarm", () => {
    expect(simParams(defs.s3).initialStates[helper(defs.s3, "alarm").entityId]).toBe("off");
  });

  it("S1 effective assumptions override only ambientLux.dark, reportIntervalMs and deadbandLux", () => {
    const a = simParams(defs.s1).assumptions;
    expect(a.ambientLux.dark).toBe(10);
    expect(a.reportIntervalMs).toBe(2000);
    expect(a.deadbandLux).toBe(0);
    expect(a.environmentEnabled).toBe(true);
    expect(a.ambientLux.dusk).toBe(DEFAULT_ASSUMPTIONS.ambientLux.dusk);
    expect(a.ambientLux.day).toBe(DEFAULT_ASSUMPTIONS.ambientLux.day);
    const { ambientLux: _a, reportIntervalMs: _r, deadbandLux: _d, environmentEnabled: _e, ...rest } = a;
    const {
      ambientLux: _da,
      reportIntervalMs: _dr,
      deadbandLux: _dd,
      environmentEnabled: _de,
      ...defaultRest
    } = DEFAULT_ASSUMPTIONS;
    expect(rest).toEqual(defaultRest);
  });

  it.each(["s2-single", "s2-restart", "s3"] as const)(
    "%s effective assumptions equal DEFAULT_ASSUMPTIONS with the environment disabled",
    (id) => {
      expect(simParams(defs[id]).assumptions).toEqual({ ...DEFAULT_ASSUMPTIONS, environmentEnabled: false });
    },
  );

  it.each(P0_IDS)("%s commands equal toEnvCommands and seed is 42", (id) => {
    const hp = simParams(defs[id]);
    expect(hp.commands).toEqual(commands(defs[id]));
    expect(hp.seed).toBe(42);
  });

  it("a stimulus on an unmapped Helper returns unmapped_stimulus naming it", () => {
    const base = defs.s1;
    const light = helper(base, "light").entityId;
    const stimulus = { atMs: 0, action: "input_boolean.turn_on" as const, entityId: light };
    const def: ScenarioDefinition = {
      ...base,
      json: { ...base.json, schedule: { stimuli: [stimulus], endMs: base.json.schedule.endMs } },
    };

    const mapped = toEnvCommands(def);
    expect(mapped).toEqual({ ok: false, error: { code: "unmapped_stimulus", stimulus } });

    const r = buildSimParams(def);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("unmapped_stimulus");
      if (r.error.code === "unmapped_stimulus") expect(r.error.stimulus.entityId).toBe(light);
    }
  });
});

describe("expected Generator failures are returned as values", () => {
  it("a lux Scenario without ambientLevel returns missing_ambient_level from every caller", () => {
    const def = s1With((json) => {
      const { ambientLevel: _drop, ...params } = json.params;
      return { ...json, params };
    });
    const expected = { ok: false, error: { code: "missing_ambient_level" } };
    expect(toEnvCommands(def)).toEqual(expected);
    expect(toServiceCalls(def)).toEqual(expected);
    expect(buildSimParams(def)).toEqual(expected);
  });

  it("a lux Scenario with an ambientLevel outside the engine's levels returns unknown_ambient_level naming it", () => {
    const level = "midnight" as unknown as PhysicalParameters["ambientLevel"];
    const def = s1With((json) => ({ ...json, params: { ...json.params, ambientLevel: level } }));
    const expected = { ok: false, error: { code: "unknown_ambient_level", level: "midnight" } };
    expect(toEnvCommands(def)).toEqual(expected);
    expect(toServiceCalls(def)).toEqual(expected);
    expect(buildSimParams(def)).toEqual(expected);
  });

  it.each(["light", "ambient", "lux"] as const)(
    "a lux Scenario without its %s Helper makes renderHaConfig return missing_helper",
    (role) => {
      const def = s1With((json) => ({ ...json, helpers: json.helpers.filter((h) => h.role !== role) }));
      expect(renderHaConfig(def)).toEqual({ ok: false, error: { code: "missing_helper", role } });
    },
  );

  it.each(["lightContributionLux", "reportIntervalMs"] as const)(
    "a lux Scenario without params.%s makes renderHaConfig return missing_param",
    (param) => {
      const def = s1With((json) => {
        const params = { ...json.params };
        delete params[param];
        return { ...json, params };
      });
      expect(renderHaConfig(def)).toEqual({ ok: false, error: { code: "missing_param", param } });
    },
  );

  it("a non-lux Scenario needs none of the Sensor_Reporter inputs", () => {
    const base = defs["s2-single"];
    const def: ScenarioDefinition = { ...base, json: { ...base.json, params: {} } };
    expect(renderHaConfig(def).ok).toBe(true);
    expect(toEnvCommands(def).ok).toBe(true);
  });
});
