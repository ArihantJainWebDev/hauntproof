import fc from "fast-check";
import { describe, it } from "vitest";
import { convertDuration } from "../../src/parse/durations";
import { fcConfig } from "../helpers/fc";

// Feature: ingest-and-ir, Property 7: Duration conversion is total and ordered correctly
// **Validates: Requirements 10.5, 10.7, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8**

type Cls = "ms" | "template" | "negative" | "unrecognised";

const UNITS: Record<string, number> = {
  days: 86_400_000,
  hours: 3_600_000,
  minutes: 60_000,
  seconds: 1000,
  milliseconds: 1,
};
const unitKey = fc.constantFrom(...Object.keys(UNITS));
const two = fc.integer({ min: 0, max: 59 });

interface Case {
  cls: Cls;
  value: unknown;
  /** Expected milliseconds for the "ms" class. */
  ms?: number;
}

const nonNegNumber = fc
  .oneof(fc.integer({ min: 0, max: 1_000_000 }), fc.double({ min: 0, max: 1e6, noNaN: true }))
  .filter((n) => !Object.is(n, -0))
  .map((n): Case => ({ cls: "ms", value: n, ms: n * 1000 }));

const hms = fc
  .record({
    h: fc.integer({ min: 0, max: 999 }),
    m: two,
    s: two,
    frac: fc.option(fc.integer({ min: 0, max: 999 }), { nil: undefined }),
  })
  .map(({ h, m, s, frac }): Case => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const base = `${pad(h)}:${pad(m)}:${pad(s)}`;
    const text = frac === undefined ? base : `${base}.${String(frac).padStart(3, "0")}`;
    return { cls: "ms", value: text, ms: h * 3_600_000 + m * 60_000 + s * 1000 + (frac ?? 0) };
  });

const hm = fc
  .record({ a: fc.integer({ min: 0, max: 999 }), b: two })
  .map(({ a, b }): Case => ({ cls: "ms", value: `${a}:${b}`, ms: a * 3_600_000 + b * 60_000 }));

const goodMapping = fc
  .uniqueArray(unitKey, { minLength: 1, maxLength: 5 })
  .chain((keys) =>
    fc.tuple(...keys.map(() => fc.integer({ min: 0, max: 10_000 }))).map((vals): Case => {
      const value: Record<string, number> = {};
      let ms = 0;
      keys.forEach((k, i) => {
        value[k] = vals[i]!;
        ms += vals[i]! * UNITS[k]!;
      });
      return { cls: "ms", value, ms };
    }),
  );

// HA time_period_seconds: a plain numeric string is seconds.
const numericString = fc
  .integer({ min: 0, max: 1_000_000 })
  .map((n): Case => ({ cls: "ms", value: String(n), ms: n * 1000 }));

// HA time_period_str: a leading "-" on a non-zero offset is negative.
const negString = fc
  .oneof(
    fc.tuple(fc.integer({ min: 0, max: 99 }), two, two).map(([h, m, s]) => `-${h}:${m}:${s}`),
    fc.tuple(fc.integer({ min: 0, max: 99 }), two).map(([h, m]) => `-${h}:${m}`),
    fc.integer({ min: 0, max: 100_000 }).map((n) => `-${n}`),
  )
  .filter((s) => /[1-9]/.test(s))
  .map((value): Case => ({ cls: "negative", value }));

const template = fc
  .tuple(
    fc.constantFrom("{{", "{%"),
    fc.constantFrom("00:00:05", "5", "1:30", "01:30:00.250", "-3", "", "states('x')"),
    fc.constantFrom("", "}}", "%}"),
    fc.constantFrom("", "00:10:00", "10:00:00"),
  )
  .chain(([open, mid, close, extra]) =>
    fc.constantFrom(
      `${open} ${mid} ${close}`,
      `${extra}${open}${mid}${close}`,
      `${open}${mid}${close}${extra}`,
    ),
  )
  .map((value): Case => ({ cls: "template", value }));

const negNumber = fc
  .double({ max: -1e-9, noNaN: true, noDefaultInfinity: true })
  .map((value): Case => ({ cls: "negative", value }));

const negMapping = fc
  .tuple(
    fc.uniqueArray(unitKey, { minLength: 1, maxLength: 5 }),
    fc.integer({ min: 0, max: 4 }),
    fc.integer({ min: 1, max: 10_000 }),
  )
  .map(([keys, idx, mag]): Case => {
    const value: Record<string, number> = {};
    keys.forEach((k) => (value[k] = 1));
    value[keys[idx % keys.length]!] = -mag;
    return { cls: "negative", value };
  });

const unrecognised = fc
  .oneof(
    fc.stringMatching(/^[a-z ]{0,10}$/),
    fc.constantFrom("1:2:3:4", "::", "1:", ":30", "--1:30", "1:30:00.", "abc:de", "1.5:30", "1:600"),
    fc.boolean(),
    fc.constant(null),
    fc.constant(undefined),
    fc.constantFrom(NaN, Infinity, -Infinity),
    fc.array(fc.integer(), { maxLength: 3 }),
    fc.constant({}),
    fc.dictionary(fc.constantFrom("foo", "week", "Hours", "ms", "years"), fc.integer({ min: 0, max: 9 }), {
      minKeys: 1,
    }),
    fc
      .tuple(unitKey, fc.constantFrom("foo", "weeks"), fc.integer({ min: 0, max: 9 }))
      .map(([k, bad, n]) => ({ [k]: n, [bad]: n })),
    fc.tuple(unitKey, fc.string()).map(([k, s]) => ({ [k]: `x${s}` })),
  )
  .map((value): Case => ({ cls: "unrecognised", value }));

const anyCase = fc.oneof(
  nonNegNumber,
  hms,
  hm,
  goodMapping,
  numericString,
  template,
  negNumber,
  negMapping,
  negString,
  unrecognised,
);

function classify(r: ReturnType<typeof convertDuration>): Cls[] {
  const classes: Cls[] = [];
  if ("ms" in r) classes.push("ms");
  if ("opaqueReason" in r) {
    if (r.opaqueReason === "duration is a template") classes.push("template");
    if (r.opaqueReason === "negative duration") classes.push("negative");
    if (r.opaqueReason === "unrecognised duration format") classes.push("unrecognised");
  }
  return classes;
}

describe("Property 7: duration conversion is total and ordered correctly", () => {
  it("never throws, lands in exactly one class, and emits the right diagnostics", () => {
    fc.assert(
      fc.property(anyCase, ({ cls, value, ms }) => {
        const r = convertDuration(value);
        const classes = classify(r);
        if (classes.length !== 1 || classes[0] !== cls) {
          throw new Error(`expected class ${cls}, got [${classes.join(",")}]: ${JSON.stringify(r)}`);
        }
        const diag = "diagnostic" in r ? r.diagnostic : undefined;
        switch (cls) {
          case "ms": {
            if (!("ms" in r) || r.ms !== ms) throw new Error(`expected ms ${ms}, got ${JSON.stringify(r)}`);
            if (diag) throw new Error("ms result must carry no diagnostic");
            if (r.ms < 0) throw new Error("ms must be non-negative");
            break;
          }
          case "template":
            if (diag) throw new Error("template result must carry no diagnostic of its own");
            break;
          case "negative":
            if (!diag || diag.severity !== "error" || !diag.message) {
              throw new Error(`negative must carry an error diagnostic: ${JSON.stringify(diag)}`);
            }
            break;
          case "unrecognised":
            if (!diag || diag.severity !== "warning" || !diag.message) {
              throw new Error(`unrecognised must carry a warning diagnostic: ${JSON.stringify(diag)}`);
            }
            break;
        }
        // Req 10.7 / 14.7: only the negative class may produce an error.
        if (cls !== "negative" && diag?.severity === "error") throw new Error("unexpected error diagnostic");
      }),
      fcConfig,
    );
  });

  it("template check wins over every format check", () => {
    fc.assert(
      fc.property(template, ({ value }) => {
        const r = convertDuration(value);
        if (!("opaqueReason" in r) || r.opaqueReason !== "duration is a template" || r.diagnostic) {
          throw new Error(`template must win: ${JSON.stringify(r)}`);
        }
      }),
      fcConfig,
    );
  });

  it("never throws on arbitrary values", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const r = convertDuration(value);
        if (classify(r).length !== 1) throw new Error(`not exactly one class: ${JSON.stringify(r)}`);
        if ("diagnostic" in r && r.diagnostic && !r.diagnostic.message) throw new Error("empty message");
      }),
      fcConfig,
    );
  });
});
