/**
 * M7 fix-template constants.
 * Source: .kiro/specs/fix-and-reverify/requirements.md, decision log F-05, F-06, F-16.
 */

/** F-05: hysteresis margin in lux. A chosen number, not a measurement; listed in "What it assumes". */
export const HYSTERESIS_MARGIN_LUX = 50;

/** F-06: `for:` duration added by `for_stabilisation`, in ms. */
export const FOR_STABILISATION_MS = 60_000;

/** F-06: FOR_STABILISATION_MS as written into the YAML. */
export const FOR_STABILISATION_TEXT = "00:01:00";

/** F-16: XOR applied to Budget.seed before deriving the three fresh seeds. */
export const FRESH_SEED_XOR = 0x7f4a7c15;
