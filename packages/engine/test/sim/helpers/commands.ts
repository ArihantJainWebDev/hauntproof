/**
 * fast-check arbitraries for `EnvCommand` lists that are valid against a generated house.
 * Source: .kiro/specs/temporal-simulator/tasks.md, task 8.1.
 *
 * "Valid" means the simulator's command validation accepts every command:
 * - `Motion` and `SetAmbient` name an area of the layout (otherwise `unknown_area`);
 * - `Door` names a door of the layout and `ManualToggle` a light of the layout;
 * - `Presence` names a person of the house (registered through `initialStates`);
 * - `FireOpaque` names an opaque trigger that exists (otherwise `unknown_automation`
 *   or `not_an_opaque_trigger`), and is only generated when the house has one;
 * - `Advance` uses the explorer set {1 s, 5 s, 30 s, 2 min, 10 min, "to_next_timer"}
 *   (03 §3.4), never a negative delta.
 */

import fc from "fast-check";
import type { AmbientLevel, EnvCommand } from "../../../src/types";
import { houseArb, type GeneratedHouse, type HouseGenOptions } from "./houseGen";

/** The explorer's `Advance` set (03 §3.4). */
export const ADVANCE_DELTAS: ReadonlyArray<number | "to_next_timer"> = [
  1_000,
  5_000,
  30_000,
  120_000,
  600_000,
  "to_next_timer",
];

const AMBIENT_LEVELS: readonly AmbientLevel[] = ["dark", "dusk", "day"];

/** One command that is valid against `house`. */
export function commandArb(house: GeneratedHouse): fc.Arbitrary<EnvCommand> {
  const { pools, opaqueTriggers } = house;
  const options: Array<fc.WeightedArbitrary<EnvCommand>> = [
    {
      arbitrary: fc
        .record({ area: fc.constantFrom(...pools.areaIds), on: fc.boolean() })
        .map(({ area, on }): EnvCommand => ({ kind: "Motion", area, on })),
      weight: 3,
    },
    {
      arbitrary: fc
        .record({ area: fc.constantFrom(...pools.areaIds), level: fc.constantFrom(...AMBIENT_LEVELS) })
        .map(({ area, level }): EnvCommand => ({ kind: "SetAmbient", area, level })),
      weight: 2,
    },
    {
      arbitrary: fc.constantFrom(...pools.lights).map((light): EnvCommand => ({ kind: "ManualToggle", light })),
      weight: 1,
    },
    {
      arbitrary: fc.constantFrom(...ADVANCE_DELTAS).map((deltaMs): EnvCommand => ({ kind: "Advance", deltaMs })),
      weight: 4,
    },
  ];
  if (pools.doors.length > 0) {
    options.push({
      arbitrary: fc
        .record({ entityId: fc.constantFrom(...pools.doors), open: fc.boolean() })
        .map(({ entityId, open }): EnvCommand => ({ kind: "Door", entityId, open })),
      weight: 2,
    });
  }
  if (pools.persons.length > 0) {
    options.push({
      arbitrary: fc
        .record({ person: fc.constantFrom(...pools.persons), home: fc.boolean() })
        .map(({ person, home }): EnvCommand => ({ kind: "Presence", person, home })),
      weight: 1,
    });
  }
  if (opaqueTriggers.length > 0) {
    options.push({
      arbitrary: fc
        .constantFrom(...opaqueTriggers)
        .map(({ automationId, triggerIndex }): EnvCommand => ({ kind: "FireOpaque", automationId, triggerIndex })),
      weight: 1,
    });
  }
  return fc.oneof(...options);
}

export interface CommandListOptions {
  minLength?: number;
  /** Default 12. The explorer default is 20 (03 §3.4); smaller keeps properties fast. */
  maxLength?: number;
}

/** A list of commands that are valid against `house`. */
export function commandsArb(house: GeneratedHouse, options: CommandListOptions = {}): fc.Arbitrary<EnvCommand[]> {
  return fc.array(commandArb(house), { minLength: options.minLength ?? 0, maxLength: options.maxLength ?? 12 });
}

/** A generated house together with a valid command list for it. */
export function houseWithCommandsArb(
  houseOptions: HouseGenOptions = {},
  commandOptions: CommandListOptions = {},
): fc.Arbitrary<{ house: GeneratedHouse; commands: EnvCommand[] }> {
  return houseArb(houseOptions).chain((house) =>
    commandsArb(house, commandOptions).map((commands) => ({ house, commands })),
  );
}
