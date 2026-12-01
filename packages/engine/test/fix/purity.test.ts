/// <reference types="node" />
/**
 * Static purity scan of packages/engine/src/fix/ (task 7.19). Requirements 14.2, 14.3.
 *
 * - No clock, randomness, DOM or network: `Date.now`, `performance`, `Math.random`,
 *   `window`, `document`, `fetch`, `XMLHttpRequest` (14.2).
 * - Expected failures are values: no `throw`, and the only `try`/`catch` is the one in
 *   `yamlEdit.ts` around the `yaml` library call (14.3).
 * - No import from `apps/web`, and no relative import that leaves `packages/engine/src`.
 *
 * Every `.ts` file under src/fix/ is found recursively, so files added later (for example
 * `templates/motionClearOff.ts`) are scanned without editing this test. Comments and the
 * contents of string, template and regex literals are blanked by the shared
 * `stripComments` lexer before scanning, so header comments such as "no throw, no catch"
 * and reason text such as "the YAML document" are not flagged. Identifier matching is
 * case-sensitive, so the `yaml` type `Document` is not read as the DOM `document`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { stripComments } from "../env/helpers/stripComments";

const ENGINE_DIR = fileURLToPath(new URL("../../", import.meta.url));
const SRC_DIR = path.join(ENGINE_DIR, "src");
const FIX_DIR = path.join(SRC_DIR, "fix");

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTs(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out.sort();
}

const files = listTs(FIX_DIR).map((full) => {
  const raw = fs.readFileSync(full, "utf8");
  return {
    full,
    rel: path.relative(FIX_DIR, full).split(path.sep).join("/"),
    raw,
    code: stripComments(raw),
  };
});

interface Hit {
  line: number;
  match: string;
}

/** Every match of `pattern` in comment- and literal-stripped `src`, with 1-based lines. */
function scan(src: string, pattern: RegExp): Hit[] {
  const code = stripComments(src);
  const re = new RegExp(pattern.source, "g");
  return [...code.matchAll(re)].map((m) => ({ line: code.slice(0, m.index).split("\n").length, match: m[0] }));
}

function hits(pattern: RegExp): string[] {
  const re = new RegExp(pattern.source, "g");
  return files.flatMap((f) =>
    [...f.code.matchAll(re)].map((m) => `src/fix/${f.rel}:${f.code.slice(0, m.index).split("\n").length}: ${m[0]}`),
  );
}

const BANNED: ReadonlyArray<[string, RegExp]> = [
  ["Date.now", /\bDate\s*\.\s*now\b/],
  ["Math.random", /\bMath\s*\.\s*random\b/],
  ["performance", /\bperformance\b/],
  ["window", /\bwindow\b/],
  ["document", /\bdocument\b/],
  ["fetch", /\bfetch\b/],
  ["XMLHttpRequest", /\bXMLHttpRequest\b/],
  ["throw", /\bthrow\b/],
];
const TRY = /\btry\s*\{/;
const CATCH = /\bcatch\b/;

function flagged(src: string): string[] {
  return BANNED.filter(([, re]) => scan(src, re).length > 0).map(([name]) => name);
}

/** Module specifiers of static imports, re-exports, dynamic imports and requires. */
function specifiers(raw: string): string[] {
  const out: string[] = [];
  for (const m of raw.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+["']([^"']+)["']/gms)) out.push(m[1]!);
  for (const m of raw.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]!);
  for (const m of raw.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']/g)) out.push(m[1]!);
  return out;
}

const pkg = JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, "package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
};
const ALLOWED_PACKAGES = new Set(Object.keys(pkg.dependencies ?? {}));

/** Why a specifier is not allowed in `fromFile`, or null when it is. */
function badImport(fromFile: string, spec: string): string | null {
  if (/apps[\\/]web|@hauntproof\/web/.test(spec)) return "imports from apps/web";
  if (spec.startsWith(".")) {
    const target = path.resolve(path.dirname(fromFile), spec);
    const rel = path.relative(SRC_DIR, target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return "relative import leaves packages/engine/src";
    return null;
  }
  const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
  return ALLOWED_PACKAGES.has(name) ? null : "package is not an engine dependency";
}

describe("purity scanner self-check", () => {
  it.each([
    "// no throw, no catch, no Date.now()",
    "/** Pure: no clock, no randomness, no throw, no catch. Uses no window or document. */",
    'const s = "was not found in the YAML document";',
    "const t = 'try { } catch (e) { throw e; }';",
    "const u = `the window-independent loop check ${count} fetch Math.random performance`;",
    'import type { Document, Node } from "yaml";',
    "const r = /throw|catch/;",
  ])("does not flag %j", (src) => {
    expect(flagged(src)).toEqual([]);
    expect(scan(src, CATCH)).toEqual([]);
  });

  it.each<[string, string]>([
    ["const t = Date.now();", "Date.now"],
    ["const r = Math.random();", "Math.random"],
    ["const p = performance.now();", "performance"],
    ["window.alert(1);", "window"],
    ["document.body;", "document"],
    ['fetch("/x");', "fetch"],
    ["new XMLHttpRequest();", "XMLHttpRequest"],
    ['throw new Error("x");', "throw"],
  ])("flags %j as %s", (src, name) => {
    expect(flagged(src)).toEqual([name]);
  });

  it("finds code after a literal or comment and inside template ${ … }", () => {
    expect(flagged('const u = "http://x"; Date.now();')).toEqual(["Date.now"]);
    expect(flagged("/* catch */ const t = `a ${window.x} b`;")).toEqual(["window"]);
    expect(scan("try {\n  f();\n} catch (e) {}", CATCH)).toEqual([{ line: 3, match: "catch" }]);
  });

  it("reports the source line after a multi-line comment", () => {
    expect(scan("/* a\n b */\nconst x = 1;\nthrow x;", /\bthrow\b/)).toEqual([{ line: 4, match: "throw" }]);
  });

  it("classifies import specifiers", () => {
    const from = path.join(FIX_DIR, "templates", "x.ts");
    expect(specifiers('import { a } from "../../types";\nexport * from "./base";\nconst m = import("yaml");')).toEqual([
      "../../types",
      "./base",
      "yaml",
    ]);
    expect(badImport(from, "../../types")).toBeNull();
    expect(badImport(from, "yaml")).toBeNull();
    expect(badImport(from, "../../../test/x")).toBe("relative import leaves packages/engine/src");
    expect(badImport(from, "../../../../../apps/web/src/features/fixes/applyDiff")).toBe("imports from apps/web");
    expect(badImport(from, "@hauntproof/web")).toBe("imports from apps/web");
    expect(badImport(from, "react")).toBe("package is not an engine dependency");
  });
});

describe("src/fix purity (Requirements 14.2, 14.3)", () => {
  it("reads every .ts file under src/fix, including subdirectories", () => {
    const rels = files.map((f) => f.rel);
    expect(rels).toContain("yamlEdit.ts");
    expect(rels).toContain("reverify.ts");
    expect(rels).toContain("templates/hysteresis.ts");
  });

  it.each(BANNED)("contains no %s", (_name, pattern) => {
    expect(hits(pattern)).toEqual([]);
  });

  it("has exactly one try and one catch, both in yamlEdit.ts", () => {
    const tries = hits(TRY);
    const catches = hits(CATCH);
    expect(tries).toHaveLength(1);
    expect(catches).toHaveLength(1);
    expect(tries[0]).toMatch(/^src\/fix\/yamlEdit\.ts:/);
    expect(catches[0]).toMatch(/^src\/fix\/yamlEdit\.ts:/);
  });

  it("imports nothing from apps/web and nothing outside packages/engine/src", () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const spec of specifiers(f.raw)) {
        const why = badImport(f.full, spec);
        if (why !== null) bad.push(`src/fix/${f.rel}: ${spec} (${why})`);
      }
    }
    expect(bad).toEqual([]);
  });
});
