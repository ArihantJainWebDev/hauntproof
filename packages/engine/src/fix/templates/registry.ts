/**
 * Fix template registry (Requirement 2.1; F-11).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Template interface" and module table.
 *
 * Re-exports the template interface, the template context and the shared selection
 * helpers from `base.ts`, and defines `TEMPLATE_ORDER`. The templates import `base.ts`
 * directly, so this module is the only one that imports the templates (no import cycle).
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import type { Template } from "./base";
import { forStabilisation } from "./forStabilisation";
import { hysteresis } from "./hysteresis";
import { motionClearOff } from "./motionClearOff";
import { restartMode } from "./restartMode";

export * from "./base";

/**
 * The built templates in proposal order (Requirement 2.1): restart_mode, hysteresis,
 * for_stabilisation, motion_clear_off. A plain array literal, so the optional
 * motion_clear_off group is one entry to remove (with its import) without touching the others.
 */
export const TEMPLATE_ORDER: readonly Template[] = [restartMode, hysteresis, forStabilisation, motionClearOff];
