/// <reference types="node" />
/**
 * Static scan of packages/engine/src/annotate/ (task 3.3).
 * Requirements 6.1 (no second lux formula), 12.2 (no forbidden words in literals),
 * 13.1 to 13.3 (location, imports, no clock, randomness, DOM, network or exceptions).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { stripComments } from "../env/helpers/stripComments";

const DIR = fileURLToPath(new URL("../../src/annotate/", import.meta.url));
const files = fs
  .readdirSync(DIR, { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(".ts"))
  .map((e) => e.name)
  .sort()
  .map((name) => {
    const raw = fs.readFileSync(path.join(DIR, name), "utf8");
    return { name, raw, code: stripComments(raw) };
  });

function hits(pattern: RegExp): string[] {
  const re = new RegExp(pattern.source, "g");
  return files.flatMap((f) => [...f.code.matchAll(re)].map((m) => `src/annotate/${f.name}:${f.code.slice(0, m.index).split("\n").length}: ${m[0]}`));
}

/** String and template literal texts (same approach as test/explore/claims.test.ts). */
function literals(raw: string): string[] {
  const code = stripComments(raw);
  const out: string[] = [];
  for (const m of code.matchAll(/"[ ]*"|'[ ]*'|`[^`]*`/g)) out.push(raw.slice(m.index, m.index + m[0].length));
  return out;
}

const BANNED: ReadonlyArray<[string, RegExp]> = [
  ["Date.now", /\bDate\.now\b/],
  ["Math.random", /\bMath\.random\b/],
  ["performance", /\bperformance\b/],
  ["window", /\bwindow\b/],
  ["document", /\bdocument\b/],
  ["fetch", /\bfetch\s*\(/],
  ["XMLHttpRequest", /\bXMLHttpRequest\b/],
  ["WebSocket", /\bWebSocket\b/],
  ["throw", /\bthrow\b/],
  ["try", /\btry\s*\{/],
  ["catch", /\bcatch\s*[({]/],
  ["ambientLux index", /\bambientLux\s*\[/],
  ["contributionLux", /\bcontributionLux\b/],
];

const FORBIDDEN = /\b(safe|safety|prove|proves|proven|guarantee|guaranteed)\b/i;

describe("src/annotate purity (Req 6.1, 12.2, 13.1 to 13.3)", () => {
  it("reads every module of src/annotate", () => {
    expect(files.map((f) => f.name)).toEqual([
      "annotate.ts",
      "causes.ts",
      "conditions.ts",
      "flips.ts",
      "fold.ts",
      "index.ts",
      "indexes.ts",
      "lux.ts",
      "response.ts",
      "setup.ts",
      "text.ts",
      "trigger.ts",
      "types.ts",
      "validate.ts",
      "violation.ts",
    ]);
  });
  it.each(BANNED)("contains no %s", (_name, pattern) => {
    expect(hits(pattern)).toEqual([]);
  });
  it("finds a banned pattern in a sample (positive control)", () => {
    expect(stripComments("const x = Date.now(); // throw").match(/\bDate\.now\b/)).not.toBeNull();
    expect(stripComments("// throw\n").match(/\bthrow\b/)).toBeNull();
  });
  it("calls areaLux only from lux.ts", () => {
    const callers = files.filter((f) => /\bareaLux\s*\(/.test(f.code)).map((f) => f.name);
    expect(callers).toEqual(["lux.ts"]);
  });
  it("has no forbidden word in any string literal", () => {
    const bad = files.flatMap((f) => literals(f.raw).filter((l) => FORBIDDEN.test(l)).map((l) => `${f.name}: ${l}`));
    expect(bad).toEqual([]);
  });
  it("imports only from the engine's types, sim, env, spec, explore and its own files", () => {
    const allowed = /^(\.\.\/types|\.\.\/sim|\.\.\/sim\/[A-Za-z]+|\.\.\/env|\.\.\/spec|\.\.\/spec\/[A-Za-z]+|\.\.\/explore|\.\.\/explore\/[A-Za-z]+|\.\/[A-Za-z]+)$/;
    const bad: string[] = [];
    for (const f of files) {
      for (const m of f.raw.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gms)) {
        if (!allowed.test(m[1]!)) bad.push(`src/annotate/${f.name}: ${m[1]}`);
      }
      expect(f.raw).not.toMatch(/\bimport\s*\(/);
      expect(f.raw).not.toMatch(/\brequire\s*\(/);
    }
    expect(bad).toEqual([]);
  });
});
