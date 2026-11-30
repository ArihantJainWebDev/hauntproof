/// <reference types="node" />
/**
 * Static scan of packages/engine/src/env/ (task 3.6).
 * Requirements 2.9 (one implementation of the lux formula), 2.10 (no TraceStep use),
 * 7.1 (no clock, no randomness, no DOM, no network, no exception handling).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { stripComments } from "./helpers/stripComments";

const ENV_DIR = fileURLToPath(new URL("../../src/env/", import.meta.url));

const envFiles = fs
  .readdirSync(ENV_DIR, { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(".ts"))
  .map((e) => e.name)
  .sort()
  .map((name) => ({ name, code: stripComments(fs.readFileSync(path.join(ENV_DIR, name), "utf8")) }));

function hits(pattern: RegExp, skip: (name: string) => boolean = () => false): string[] {
  const re = new RegExp(pattern.source, "g");
  return envFiles
    .filter((f) => !skip(f.name))
    .flatMap((f) =>
      [...f.code.matchAll(re)].map((m) => `src/env/${f.name}:${f.code.slice(0, m.index).split("\n").length}: ${m[0]}`),
    );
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
  ["TraceStep", /\bTraceStep\b/],
];

describe("src/env purity (Req 2.9, 2.10, 7.1)", () => {
  it("reads every module of src/env", () => {
    expect(envFiles.map((f) => f.name)).toEqual([
      "assumptions.ts",
      "index.ts",
      "lux.ts",
      "model.ts",
      "reported.ts",
      "types.ts",
      "validate.ts",
    ]);
  });

  it.each(BANNED)("contains no %s", (_name, pattern) => {
    expect(hits(pattern)).toEqual([]);
  });

  it("indexes ambientLux by a level only in lux.ts", () => {
    expect(hits(/\bambientLux\s*\[/, (name) => name === "lux.ts")).toEqual([]);
  });

  it("sees the ambientLux index that lux.ts does contain (positive control)", () => {
    expect(hits(/\bambientLux\s*\[/).some((h) => h.startsWith("src/env/lux.ts:"))).toBe(true);
  });

  it("imports only from ../types, ../sim and files in src/env", () => {
    const allowed = /^(\.\.\/types|\.\.\/sim|\.\/[A-Za-z]+)$/;
    // Import specifiers are string literals, which stripComments blanks, so read them
    // from the raw source of import/export-from lines.
    const bad: string[] = [];
    for (const name of envFiles.map((f) => f.name)) {
      const raw = fs.readFileSync(path.join(ENV_DIR, name), "utf8");
      for (const m of raw.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gms)) {
        if (!allowed.test(m[1]!)) bad.push(`src/env/${name}: ${m[1]}`);
      }
      expect(raw).not.toMatch(/\bimport\s*\(/);
      expect(raw).not.toMatch(/\brequire\s*\(/);
    }
    expect(bad).toEqual([]);
  });
});
