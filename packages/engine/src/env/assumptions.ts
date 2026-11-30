/**
 * Default modelling assumptions (03 §3.2, §3.3; Req 1.7).
 * These are modelled assumptions, not measurements. They are shown in the
 * Assumptions drawer and included in exported reports.
 *
 * The cascade bound and horizon come from the simulator so the two never disagree.
 * The object is frozen; callers spread it to override fields.
 */

import { DEFAULT_CASCADE_BOUND, DEFAULT_HORIZON_MS } from "../sim";
import type { Assumptions } from "../types";

export const DEFAULT_ASSUMPTIONS: Readonly<Assumptions> = Object.freeze({
  reportIntervalMs: 2_000,
  deadbandLux: 5,
  defaultLightContributionLux: 350,
  ambientLux: Object.freeze({ dark: 5, dusk: 80, day: 600 }),
  ordering: "A-ORD-fifo",
  cascadeBound: DEFAULT_CASCADE_BOUND,
  horizonMs: DEFAULT_HORIZON_MS,
  environmentEnabled: true,
});
