/// <reference types="node" />
/**
 * Static scan of packages/engine/src/explore/ (task 9.6). Requirements 9.4, 12.2, 12.4.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { stripComments } from "../env/helpers/stripComments";

const DIR = fileURLToPath(new URL("../../src/explore/", import.meta.url));

const files = fs
  .readdirSync(DIR)
  .filter((n) => n.endsWith(".ts"))
  .sort()
  .map((name) => {
    const raw = fs.readFileSync(path.join(DIR, name), "utf8");
    return { name, raw, code: stripComments(raw) };
  });

function hits(pattern: RegExp, only?: (name: string) => boolean): string[] {
  const re = new RegExp(pattern.source, "g");
  return files
    .filter((f) => only === undefined || only(f.name))
    .flatMap((f) => [...f.code.matchAll(re)].map((m) => `src/explore/${f.name}:${f.code.slice(0, m.index).split("\n").length}: ${m[0]}`));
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
  ["interruptAfterTimeLimit", /\binterruptAfterTimeLimit\b/],
  ["skipAllAfterTimeLimit", /\bskipAllAfterTimeLimit\b/],
  ["fc.assert", /\bfc\.assert\b/],
];

describe("src/explore purity (Req 9.4, 12.2, 12.4)", () => {
  it("reads every module of src/explore", () => {
    expect(files.map((f) => f.name)).toEqual([
      "causal.ts",
      "commands.ts",
      "defaults.ts",
      "explore.ts",
      "findings.ts",
      "index.ts",
      "keys.ts",
      "loopCheck.ts",
      "path.ts",
      "replay.ts",
      "run.ts",
      "seeds.ts",
      "targets.ts",
      "types.ts",
      "validate.ts",
    ]);
  });

  it.each(BANNED)("contains no %s", (_name, pattern) => {
    expect(hits(pattern)).toEqual([]);
  });

  it("has exactly one try and one catch, both in replay.ts", () => {
    const tries = hits(/\btry\s*\{/);
    const catches = hits(/\bcatch\s*[({]/);
    expect(tries).toHaveLength(1);
    expect(catches).toHaveLength(1);
    expect(tries[0]).toMatch(/^src\/explore\/replay\.ts:/);
    expect(catches[0]).toMatch(/^src\/explore\/replay\.ts:/);
  });

  it("passes an explicit seed to every fc.check call", () => {
    let calls = 0;
    for (const f of files) {
      for (const m of f.code.matchAll(/\bfc\.check\s*\(/g)) {
        calls += 1;
        const rest = f.code.slice(m.index);
        const end = rest.indexOf(");");
        expect(end).toBeGreaterThan(0);
        expect(rest.slice(0, end)).toMatch(/\bseed\b/);
      }
    }
    expect(calls).toBe(2); // explore.ts and replay.ts
  });

  it("imports only from the engine modules it uses and fast-check", () => {
    const allowed = /^(fast-check|\.\.\/types|\.\.\/sim|\.\.\/env|\.\.\/spec|\.\.\/spec\/timeline|\.\/[A-Za-z]+)$/;
    const bad: string[] = [];
    for (const f of files) {
      for (const m of f.raw.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gms)) {
        if (!allowed.test(m[1]!)) bad.push(`src/explore/${f.name}: ${m[1]}`);
      }
      expect(f.raw).not.toMatch(/\bimport\s*\(/);
      expect(f.raw).not.toMatch(/\brequire\s*\(/);
    }
    expect(bad).toEqual([]);
  });
});
