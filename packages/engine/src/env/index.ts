/**
 * Public surface of the environment model (M3).
 * Source: .kiro/specs/environment-model/design.md, "Module layout".
 *
 * `reportedValue` and `validateEnvironmentInputs` stay internal.
 */

export { DEFAULT_ASSUMPTIONS } from "./assumptions";
export { areaLux, effectiveContribution } from "./lux";
export { createEnvironmentModel } from "./model";
export type { CreateEnvironmentResult, EnvError, EnvironmentModel, LightContribution } from "./types";
