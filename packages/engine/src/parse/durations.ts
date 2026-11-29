import type { Diagnostic, SourceRange } from "../types";
import { err, warn } from "./diagnostics";

export type DurationResult =
  | { ms: number }
  | { opaqueReason: string; diagnostic?: Diagnostic };

const HMS = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/;
const HM = /^(\d+):(\d{1,2})$/;
// Plain decimal number in a string, e.g. "5", "-2.5", ".5", "5." (Python float() accepts these).
const NUMERIC_STRING = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;

const MAPPING_KEYS: Record<string, number> = {
  days: 86_400_000,
  hours: 3_600_000,
  minutes: 60_000,
  seconds: 1000,
  milliseconds: 1,
};

function unrecognised(range?: SourceRange): DurationResult {
  return {
    opaqueReason: "unrecognised duration format",
    diagnostic: warn("unrecognised duration format", range ? { range } : undefined),
  };
}

function negative(range?: SourceRange): DurationResult {
  return {
    opaqueReason: "negative duration",
    diagnostic: err("negative duration is not allowed", range ? { range } : undefined),
  };
}

/**
 * Converts a Home Assistant duration value to milliseconds (Req 14).
 * Order: template, number, HH:MM:SS[.mmm], A:B (hours:minutes), mapping.
 * Never evaluates a template. It does not catch exceptions: it only receives plain values,
 * and an internal bug must surface to the parseAutomations catch (Property 2).
 *
 * HA forms (homeassistant/helpers/config_validation.py, `time_period` = Any of
 * `time_period_str`, `time_period_seconds`, timedelta, `time_period_dict`):
 *  - `time_period_str`: optional leading "-" makes the offset negative ("-00:00:05").
 *  - `time_period_seconds`: `float(value)` so a numeric string such as "5" is seconds.
 */
export function convertDuration(value: unknown, range?: SourceRange): DurationResult {
  if (typeof value === "string") {
    if (value.includes("{{") || value.includes("{%")) {
      return { opaqueReason: "duration is a template" };
    }
    let s = value.trim();
    // time_period_str: leading "-" negates the offset.
    const isNeg = s.startsWith("-");
    if (isNeg) s = s.slice(1);
    const signed = (ms: number): DurationResult => (isNeg && ms !== 0 ? negative(range) : { ms });
    let m = HMS.exec(s);
    if (m) {
      const frac = m[4] ? Number(m[4].padEnd(3, "0")) : 0;
      return signed(Number(m[1]) * 3_600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1000 + frac);
    }
    m = HM.exec(s);
    if (m) return signed(Number(m[1]) * 3_600_000 + Number(m[2]) * 60_000);
    // time_period_seconds: float(value). Only the plain decimal form is accepted here.
    if (NUMERIC_STRING.test(value.trim())) return signed(Math.abs(Number(value.trim())) * 1000);
    return unrecognised(range);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return unrecognised(range);
    if (value < 0) return negative(range);
    return { ms: value * 1000 };
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return unrecognised(range);
    let total = 0;
    let isNegative = false;
    for (const [k, v] of entries) {
      if (!Object.prototype.hasOwnProperty.call(MAPPING_KEYS, k)) return unrecognised(range);
      if (typeof v !== "number" || !Number.isFinite(v)) return unrecognised(range);
      if (v < 0) isNegative = true;
      total += v * MAPPING_KEYS[k]!;
    }
    return isNegative ? negative(range) : { ms: total };
  }
  return unrecognised(range);
}
