import type { Monitor, SpecAtom, SpecCondition } from "../types";
import { getPattern, type PatternId, type SlotKind } from "./grammar";

/**
 * Pretty_Printer for house-spec Monitors (Req 11.1–11.3).
 *
 * The output is one canonical Sentence: the Keywords of the Monitor's
 * Supported_Pattern in upper case, single spaces, `TIMES` after the flip
 * count and no trailing period. `range` and `sentence` are ignored, so the
 * printed text re-parses to the same Monitor without them (Req 11.4).
 */

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

/**
 * Print a duration with the largest unit that divides it exactly: hours,
 * then minutes, then seconds; singular for 1, plural otherwise (Req 11.2).
 * A duration that is not a whole number of seconds (outside the generated
 * input space) falls back to a decimal count of seconds.
 */
export function printDuration(ms: number): string {
  if (ms % MS_PER_HOUR === 0) return withUnit(ms / MS_PER_HOUR, "HOUR");
  if (ms % MS_PER_MINUTE === 0) return withUnit(ms / MS_PER_MINUTE, "MINUTE");
  if (ms % MS_PER_SECOND === 0) return withUnit(ms / MS_PER_SECOND, "SECOND");
  return withUnit(ms / MS_PER_SECOND, "SECOND", printThreshold(ms / MS_PER_SECOND));
}

function withUnit(count: number, unit: string, text: string = String(count)): string {
  return `${text} ${unit}${count === 1 ? "" : "S"}`;
}

/**
 * Print a threshold in plain decimal notation, without an exponent, from the
 * digits of `String(value)` (the shortest form that parses back to the same
 * number) (Req 11.3). `1.234567890123e-7` → `0.0000001234567890123`,
 * `1e+21` → `1000000000000000000000`, `2.50` → `2.5`, `-0` → `0`.
 * Non-finite values (never produced by the parser) print as `String(value)`.
 */
export function printThreshold(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const s = String(value === 0 ? 0 : value);
  const negative = s.startsWith("-");
  const unsigned = negative ? s.slice(1) : s;

  const eIdx = unsigned.search(/e/i);
  const mantissa = eIdx === -1 ? unsigned : unsigned.slice(0, eIdx);
  const exponent = eIdx === -1 ? 0 : Number(unsigned.slice(eIdx + 1));

  const dot = mantissa.indexOf(".");
  const intPart = dot === -1 ? mantissa : mantissa.slice(0, dot);
  const fracPart = dot === -1 ? "" : mantissa.slice(dot + 1);
  const digits = intPart + fracPart;
  // Position of the decimal point within `digits` after applying the exponent.
  const point = intPart.length + exponent;

  let whole: string;
  let frac: string;
  if (point <= 0) {
    whole = "0";
    frac = "0".repeat(-point) + digits;
  } else if (point >= digits.length) {
    whole = digits + "0".repeat(point - digits.length);
    frac = "";
  } else {
    whole = digits.slice(0, point);
    frac = digits.slice(point);
  }

  whole = whole.replace(/^0+(?=[0-9])/, "");
  frac = frac.replace(/0+$/, "");
  const body = frac === "" ? whole : `${whole}.${frac}`;
  return negative && body !== "0" ? `-${body}` : body;
}

function printAtom(a: SpecAtom): string {
  if (a.kind === "is") {
    return `${a.entityId} IS ${a.negated ? "NOT " : ""}${a.state}`;
  }
  return `${a.entityId} ${a.op === "above" ? "ABOVE" : "BELOW"} ${printThreshold(a.value)}`;
}

function printCondition(c: SpecCondition): string {
  return c.map(printAtom).join(" AND ");
}

/** Fill a pattern's template from `grammar.ts` with the given slot texts. */
function render(id: PatternId, slots: Readonly<Partial<Record<SlotKind, string>>>): string {
  const parts: string[] = [];
  for (const e of getPattern(id).elements) {
    parts.push(e.type === "keyword" ? e.keyword : (slots[e.slot] ?? ""));
  }
  return parts.join(" ");
}

/** Print a Monitor as one canonical Sentence (Req 11.1–11.3). */
export function printMonitor(m: Monitor): string {
  switch (m.kind) {
    case "Stability":
      return render("ubiquitous", {
        entity: m.entityId,
        count: String(m.maxFlips),
        duration: printDuration(m.windowMs),
      });
    case "Invariant":
      return render("stateDriven", {
        condition: printCondition(m.guard),
        entity: m.forbidden.entityId,
        state: m.forbidden.state,
        duration: printDuration(m.toleranceMs),
      });
    case "Response":
      return render("eventDriven", {
        condition: printCondition(m.trigger),
        entity: m.required.entityId,
        state: m.required.state,
        duration: printDuration(m.withinMs),
      });
  }
}
