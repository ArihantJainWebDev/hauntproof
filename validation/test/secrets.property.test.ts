// Property test for the Results_Scan (task 5.8).
// Feature: ha-agreement, Property 7: Results_Scan detects planted tokens
// **Validates: Requirements 17.7**
// Tokens are built at runtime from generated parts so this file holds no Token_Like_String literal.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TOKEN_RE, resultsScan } from "../src/secrets.mjs";
import { fcConfig, logSeed } from "./helpers/fc";

const NAME = "Feature: ha-agreement, Property 7: Results_Scan detects planted tokens";

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const B64URL = `${ALNUM}-_`;
const NAME_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

const charsArb = (alphabet: string, minLength: number, maxLength: number): fc.Arbitrary<string> =>
  fc.string({ unit: fc.constantFrom(...alphabet.split("")), minLength, maxLength });

/** A base64url segment holding at least one alphanumeric character so `\b` can bound it. */
const segmentArb: fc.Arbitrary<string> = fc
  .tuple(charsArb(B64URL, 0, 30), fc.constantFrom(...ALNUM.split("")), charsArb(B64URL, 0, 30))
  .map(([a, c, b]) => a + c + b);

/** A JSON-object key starting with a letter, like the `alg`/`typ`/`iss` keys of a real HA token. */
const keyArb: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")), fc.string({ maxLength: 7 }))
  .map(([first, rest]) => first + rest);

/**
 * A JWT-shaped string: the header is base64url of a generated JSON object whose keys start
 * with a letter, so it encodes to `eyJ...` like a real HA token.
 */
const jwtArb: fc.Arbitrary<string> = fc
  .tuple(fc.dictionary(keyArb, fc.string({ maxLength: 8 }), { minKeys: 1, maxKeys: 3 }), segmentArb, segmentArb)
  .map(([obj, payload, sig]) => [Buffer.from(JSON.stringify(obj)).toString("base64url"), payload, sig].join("."));

/** A configured HA_Token value: no whitespace and no dot, so it is never JWT-shaped. */
const configuredArb: fc.Arbitrary<string> = fc
  .tuple(charsArb(ALNUM, 12, 40), charsArb(B64URL, 0, 12))
  .map(([a, b]) => `${a}${b}`);

/** Base text: arbitrary unicode plus base64url-and-dot runs that come close to the token shape. */
const baseTextArb: fc.Arbitrary<string> = fc
  .array(fc.oneof(fc.string({ unit: "grapheme", maxLength: 40 }), charsArb(`${B64URL}.`, 0, 40)), { maxLength: 6 })
  .map((parts) => parts.join(""));

const DELIMS = [" ", "\n", "\t", "\"", ",", ":", "\r\n"] as const;
const delimArb = fc.constantFrom(...DELIMS);

type Planted = "none" | "jwt" | "configured";

interface FileSpec {
  name: string;
  gz: boolean;
  planted: Planted;
  base: string;
  pos: number; // 0..1 fraction of base where the token goes
  before: string;
  after: string;
  jwt: string;
}

const fileSpecArb: fc.Arbitrary<Omit<FileSpec, "name">> = fc.record({
  gz: fc.boolean(),
  planted: fc.constantFrom<Planted>("none", "jwt", "configured"),
  base: baseTextArb,
  pos: fc.double({ min: 0, max: 1, noNaN: true }),
  before: delimArb,
  after: delimArb,
  jwt: jwtArb,
});

const caseArb = fc.record({
  configured: configuredArb,
  names: fc.uniqueArray(charsArb(NAME_CHARS, 1, 12), { minLength: 1, maxLength: 5 }),
  ext: fc.constantFrom(".json", ".txt", ".log"),
}).chain(({ configured, names, ext }) =>
  fc.tuple(...names.map(() => fileSpecArb)).map((specs) => ({
    configured,
    files: specs.map((s, i): FileSpec => ({ ...s, name: `${names[i]}${ext}` })),
  })),
);

/** True when `text` holds no Token_Like_String for this configured value. */
function isClean(text: string, configured: string): boolean {
  return !TOKEN_RE.test(text) && !text.includes(configured);
}

function contentOf(f: FileSpec, configured: string): string | undefined {
  // The base text must itself be clean so the plant decides the outcome.
  const base = isClean(f.base, configured) ? f.base : undefined;
  if (base === undefined) return undefined;
  if (f.planted === "none") return base;
  const token = f.planted === "jwt" ? f.jwt : configured;
  // Insert at a code-point boundary so the surrounding text stays valid UTF-8.
  const cps = Array.from(base);
  const at = Math.floor(f.pos * cps.length);
  return cps.slice(0, at).join("") + f.before + token + f.after + cps.slice(at).join("");
}

describe("resultsScan: planted tokens", () => {
  it(NAME, () => {
    logSeed(NAME);
    fc.assert(
      fc.property(
        caseArb.filter(({ configured, files }) => files.every((f) => contentOf(f, configured) !== undefined)),
        ({ configured, files }) => {
          const dir = mkdtempSync(join(tmpdir(), "hp-secrets-prop-"));
          try {
            const expected: string[] = [];
            for (const f of files) {
              const text = contentOf(f, configured) as string;
              const fileName = f.gz ? `${f.name}.gz` : f.name;
              const path = join(dir, fileName);
              writeFileSync(path, f.gz ? gzipSync(Buffer.from(text, "utf8")) : text, "utf8");
              if (f.planted !== "none") expected.push(path);
            }
            // Without the configured value only JWT plants count.
            const jwtOnly = files
              .filter((f) => f.planted === "jwt")
              .map((f) => join(dir, f.gz ? `${f.name}.gz` : f.name));
            const found = resultsScan(dir, configured).map((m) => m.file).sort();
            expect(found).toEqual(expected.sort());
            expect(resultsScan(dir).map((m) => m.file).sort()).toEqual(jwtOnly.sort());
          } finally {
            rmSync(dir, { recursive: true, force: true });
          }
        },
      ),
      fcConfig,
    );
  });
});
