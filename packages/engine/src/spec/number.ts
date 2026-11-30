/**
 * Finite_Number_State (Req 12.5–12.8, 12.10): a state string is a finite
 * number when it matches the anchored decimal regex below with no padding,
 * underscores, hex, or named values, and `Number(state)` is finite. Accepts
 * `5`, `-2.5`, `.5`, `1e3`, `+7`, `5.`; rejects `" 5 "`, `1_000`, `0x10`,
 * `nan`, `inf`, `Infinity`, `1e999`, `""`. Independent of the simulator's
 * numeric code by design.
 */

const FINITE_NUMBER_STATE = /^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$/;

/**
 * Returns the numeric value of `state` when it is a Finite_Number_State,
 * otherwise `undefined`. An absent entity (`undefined`) is not a number.
 */
export function parseFiniteNumberState(state: string | undefined): number | undefined {
  if (state === undefined || !FINITE_NUMBER_STATE.test(state)) {
    return undefined;
  }
  const value = Number(state);
  return Number.isFinite(value) ? value : undefined;
}
