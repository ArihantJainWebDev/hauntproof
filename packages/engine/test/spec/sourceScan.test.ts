import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Source-scan test for the engineering constraints of the spec module
// (Req 1.2, 18.3, 21.1, 21.2, 21.3, 21.4). The test itself may use Node APIs;
// only the scanned sources under src/spec/ must not.

const ENGINE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SPEC_DIR = join(ENGINE_ROOT, "src", "spec");

const toPosix = (p: string): string => p.replace(/\\/g, "/");
const engineRel = (abs: string): string => toPosix(relative(ENGINE_ROOT, abs));

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...listTsFiles(abs));
    else if (name.endsWith(".ts")) out.push(abs);
  }
  return out.sort();
}

interface Scanned {
  /** Source with comments replaced by spaces; string literals kept. */
  readonly noComments: string;
  /** Source with comments removed and quoted ('…' / "…") string contents blanked. */
  readonly codeOnly: string;
  /** Contents of every string and template literal. */
  readonly strings: readonly string[];
}

/** Small lexer: strips `//` and block comments and collects string literals. */
function scan(src: string): Scanned {
  let noComments = "";
  let codeOnly = "";
  const strings: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      const blank = src.slice(i, stop).replace(/[^\n]/g, " ");
      noComments += blank;
      codeOnly += blank;
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let body = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\" && j + 1 < src.length) {
          body += src[j] + src[j + 1];
          j += 2;
          continue;
        }
        body += src[j];
        j++;
      }
      const literal = src.slice(i, Math.min(j + 1, src.length));
      strings.push(body);
      noComments += literal;
      // Template literals keep their text so `${...}` expressions are still scanned.
      codeOnly += c === "`" ? literal : c + " ".repeat(body.length) + c;
      i = j + 1;
      continue;
    }
    noComments += c;
    codeOnly += c;
    i++;
  }
  return { noComments, codeOnly, strings };
}

const FILES = listTsFiles(SPEC_DIR).map((abs) => {
  const scanned = scan(readFileSync(abs, "utf8"));
  return { abs, rel: engineRel(abs), ...scanned };
});

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ["try", /\btry\s*\{/],
  ["catch", /\bcatch\s*[({]/],
  ["throw", /\bthrow\b/],
  ["Date.now", /\bDate\s*\.\s*now\b/],
  ["Math.random", /\bMath\s*\.\s*random\b/],
  ["fetch", /\bfetch\b/],
  ["XMLHttpRequest", /\bXMLHttpRequest\b/],
  ["WebSocket", /\bWebSocket\b/],
  ["process.", /\bprocess\s*\./],
  ["require(", /\brequire\s*\(/],
];

function importSpecifiers(code: string): string[] {
  const specs: string[] = [];
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) specs.push(m[1] as string);
  }
  return specs;
}

describe("spec source scan (Req 1.2, 18.3, 21.1–21.4)", () => {
  it("finds the spec source files (guards against a vacuous pass)", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(20);
    expect(FILES.every((f) => f.rel.startsWith("src/spec/"))).toBe(true);
    expect(FILES.some((f) => f.rel.startsWith("src/spec/monitors/"))).toBe(true);
  });

  it("contains no try/catch, throw, clock, randomness, network, process or require", () => {
    const hits: string[] = [];
    for (const f of FILES) {
      for (const [name, re] of FORBIDDEN) {
        if (re.test(f.codeOnly)) hits.push(`${f.rel}: ${name}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("has no node: imports", () => {
    const hits = FILES.flatMap((f) =>
      importSpecifiers(f.noComments)
        .filter((s) => s.startsWith("node:"))
        .map((s) => `${f.rel}: ${s}`),
    );
    expect(hits).toEqual([]);
  });

  it("imports only from src/spec/ or src/types.ts, never src/sim/ or src/parse/", () => {
    const bad: string[] = [];
    let total = 0;
    for (const f of FILES) {
      for (const spec of importSpecifiers(f.noComments)) {
        total++;
        if (!spec.startsWith(".")) {
          bad.push(`${f.rel}: non-relative import "${spec}"`);
          continue;
        }
        const target = engineRel(resolve(dirname(f.abs), spec)).replace(/\.(js|ts)$/, "");
        const isTypes = target === "src/types";
        const inSpec = target.startsWith("src/spec/");
        if (target.startsWith("src/sim/") || target.startsWith("src/parse/") || !(isTypes || inSpec)) {
          bad.push(`${f.rel}: "${spec}" -> ${target}`);
          continue;
        }
        const abs = join(ENGINE_ROOT, target);
        if (!existsSync(`${abs}.ts`) && !existsSync(join(abs, "index.ts"))) {
          bad.push(`${f.rel}: "${spec}" does not resolve to a file`);
        }
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });

  it("has no string literal that uses the word 'safe'", () => {
    const hits = FILES.flatMap((f) =>
      f.strings.filter((s) => /\bsafe\b/i.test(s)).map((s) => `${f.rel}: ${JSON.stringify(s)}`),
    );
    expect(hits).toEqual([]);
  });

  it("the comment stripper keeps code and drops comments", () => {
    const s = scan('const a = "x // y"; // try { }\n/* throw */ const b = `safe`;');
    expect(s.codeOnly).not.toMatch(/\btry\b|\bthrow\b/);
    expect(s.noComments).toContain('"x // y"');
    expect(s.strings).toEqual(["x // y", "safe"]);
    expect(/\bsafe\b/i.test("MAX_SAFE_INTEGER")).toBe(false);
  });
});
