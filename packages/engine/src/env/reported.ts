/**
 * Reported_Value parser (E-02, D-5; Req 4.3, 4.4).
 *
 * A lux sensor's current state is the last value reported to it (or its initial
 * state). The deadband compares against that value. A state that is not a plain
 * decimal number (for example "unknown") means there is no baseline.
 *
 * `Number` alone is too lenient: `Number("")` is 0 and `Number("0x10")` is 16, and
 * neither is a report. Every string `String(value)` gives for a finite lux value
 * matches the pattern, including exponent forms such as "1e-7" and "1e+21".
 */

const DECIMAL = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

export function reportedValue(state: string | undefined): number | undefined {
  if (state === undefined || !DECIMAL.test(state)) return undefined;
  const value = Number(state);
  return Number.isFinite(value) ? value : undefined;
}
