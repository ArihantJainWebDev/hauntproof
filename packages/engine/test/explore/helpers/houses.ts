/**
 * Test houses for the explorer.
 *
 * - The Lux_Loop_House from the M3 tests, and its slowed variant whose "too bright"
 *   trigger has `for: "00:02:00"` (the MWP-10c case).
 * - A ping-pong house whose two automations toggle one light back and forth at the
 *   same instant until the cascade bound stops it (a runaway).
 * - An empty house (no automations) on the same layout, for run limits.
 */
import { parseAutomations } from "../../../src/parse";
import { collectKnownEntities, parseHouseSpec } from "../../../src/spec";
import type { IR, Layout, Monitor } from "../../../src/types";
import { LUX_LOOP_YAML, luxLoopIr, luxLoopLayout } from "../../env/helpers/luxLoopHouse";

export { AREA, LIGHT, LUX, MOTION, LUX_LOOP_YAML, luxLoopIr, luxLoopLayout } from "../../env/helpers/luxLoopHouse";

/** The lux loop with `for: "00:02:00"` on the too-bright trigger. */
export const SLOWED_LUX_LOOP_YAML = LUX_LOOP_YAML.replace(
  /(entity_id: sensor\.living_lux\r?\n\s+above: 300)/,
  `$1\n      for: "00:02:00"`,
);

export function slowedLuxLoopIr(): IR {
  return parseAutomations(SLOWED_LUX_LOOP_YAML);
}

/** Monitors parsed against the house's known entities. Fails the test on a diagnostic error. */
export function monitorsFor(text: string, ir: IR, layout: Layout): Monitor[] {
  const spec = parseHouseSpec(text, collectKnownEntities(ir, layout));
  const errors = spec.diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) throw new Error(`house spec errors: ${errors.map((d) => d.message).join("; ")}`);
  return spec.monitors;
}

export const PING_PONG_YAML = `
- id: ping
  mode: single
  triggers:
    - trigger: state
      entity_id: light.p
      to: "on"
  actions:
    - action: light.turn_off
      target:
        entity_id: light.p
- id: pong
  mode: single
  triggers:
    - trigger: state
      entity_id: light.p
      to: "off"
  actions:
    - action: light.turn_on
      target:
        entity_id: light.p
`;

export function pingPongIr(): IR {
  return parseAutomations(PING_PONG_YAML);
}

export function pingPongLayout(): Layout {
  return {
    areas: [
      {
        id: "room",
        name: "Room",
        lights: [{ entityId: "light.p", contributionLux: 100 }],
        luxSensors: [],
        motionSensors: [],
        doors: [],
      },
    ],
  };
}

export const EMPTY_IR: IR = { automations: [], coverage: { supported: 0, total: 0, unsupported: [] }, diagnostics: [] };

/** Re-exported so tests do not reach into the env helpers directly. */
export const LUX_LOOP = { ir: luxLoopIr, layout: luxLoopLayout };
