/**
 * EnvCommand to entity writes for the temporal simulator (M2).
 * Source: .kiro/specs/temporal-simulator/design.md, "Component: CommandResolver (R-27)".
 *
 * The mapping is assumption R-27 (a Hauntproof modelling choice, not Home Assistant
 * behaviour):
 * - `Motion` sets every `motionSensors` entity of the area to `on`/`off`, in layout order.
 *   The area is looked up by `Area.id`. A missing area (or no layout) is `unknown_area`.
 * - `Door` sets the named entity to `on` (open) or `off` (closed).
 * - `Presence` sets `person.<name>` to `home`/`not_home`.
 * - `ManualToggle` sets the light to `off` if it is `on`, else `on`.
 * - `SetAmbient`, `Advance` and `FireOpaque` yield no writes here: `SetAmbient` belongs
 *   to the environment port, `Advance` moves the clock, and `FireOpaque` starts a
 *   trigger path. Their validation lives in the simulator.
 *
 * Pure: no DOM, no network, no clock, no randomness, no try/catch, no sorting.
 */

import type { EnvCommand, Layout } from "../types";
import type { SimError, WriteIntent } from "./types";

export type ResolveResult = { ok: true; writes: WriteIntent[] } | { ok: false; error: SimError };

/** Resolve one command to the entity writes it causes (assumption R-27). */
export function resolveCommand(
  cmd: EnvCommand,
  layout: Layout | undefined,
  getState: (id: string) => string | undefined,
): ResolveResult {
  switch (cmd.kind) {
    case "Motion": {
      const area = layout?.areas.find((a) => a.id === cmd.area);
      if (area === undefined) {
        return { ok: false, error: { code: "unknown_area", area: cmd.area } };
      }
      const state = cmd.on ? "on" : "off";
      return { ok: true, writes: area.motionSensors.map((entityId) => ({ entityId, state })) };
    }
    case "Door":
      return { ok: true, writes: [{ entityId: cmd.entityId, state: cmd.open ? "on" : "off" }] };
    case "Presence":
      return {
        ok: true,
        writes: [{ entityId: `person.${cmd.person}`, state: cmd.home ? "home" : "not_home" }],
      };
    case "ManualToggle":
      return {
        ok: true,
        writes: [{ entityId: cmd.light, state: getState(cmd.light) === "on" ? "off" : "on" }],
      };
    case "SetAmbient":
    case "Advance":
    case "FireOpaque":
      return { ok: true, writes: [] };
  }
}
