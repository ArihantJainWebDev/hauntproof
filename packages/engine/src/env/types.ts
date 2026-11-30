/**
 * Types for the environment model (M3).
 * Source: .kiro/specs/environment-model/design.md, "Components and Interfaces".
 *
 * The frozen shared types in ../types and the port interfaces in ../sim are
 * imported and never redefined here. Types only: no runtime code.
 */

import type { EnvironmentPort } from "../sim";

/** One light entry as simulated, for the Assumptions drawer and exported reports (Req 1.6). */
export interface LightContribution {
  areaId: string;
  entityId: string;
  /** Effective_Contribution in lx: the entry's contributionLux, or the default (E-08). */
  contributionLux: number;
  /** True when the layout gave no contributionLux and the default was used (E-08). */
  defaulted: boolean;
}

/**
 * An EnvironmentPort for lux. Create one per simulator run: the instance holds the
 * ambient level, last computed lux and pending report handle of every Area (Req 1.8).
 * When `enabled` is false the object has no hooks (D-4).
 */
export interface EnvironmentModel extends EnvironmentPort {
  readonly enabled: boolean;
  /** In Layout order: areas, then lights within an area. */
  readonly contributions: readonly LightContribution[];
}

/** Expected creation failures, returned as values (Req 1.1, 1.3, 1.4). */
export type EnvError =
  /**
   * A negative or non-finite parameter. `path` is one of
   * "assumptions.reportIntervalMs", "assumptions.deadbandLux",
   * "assumptions.defaultLightContributionLux", "assumptions.ambientLux.<level>",
   * "layout.areas.<i>.lights.<j>.contributionLux".
   */
  | { code: "invalid_parameter"; path: string; value: number }
  /** A lux sensor listed in more than one Area (E-04). `areaIds` in Layout order. */
  | { code: "lux_sensor_in_several_areas"; entityId: string; areaIds: string[] };

export type CreateEnvironmentResult =
  | { ok: true; model: EnvironmentModel }
  | { ok: false; error: EnvError };
