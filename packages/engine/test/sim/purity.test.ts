/// <reference types="node" />
/**
 * Static purity scan of packages/engine/src/sim/ (task 10.2).
 * Requirements 3.4 (ordering only in ordering.ts), 12.3 and 12.4 (no clock, no
 * randomness, no DOM, no network) and 13.1 (no try/catch, failures as values; `throw`
 * is banned for engine code as well).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SIM_DIR = fileURLToPath(new URL("../../src/sim/", import.meta.url));

/**
 * Replaces comments and the contents of string, template and regex literals with
 * spaces, keeping newlines so line numbers still match the source. Code inside
 * template `${ … }` expressions is kept and scanned.
 *
 * Limits (a lexer, not a parser):
 * - A `/` starts a regex literal only when the previous non-space code character is
 *   one of `( , = : [ ! & | ? { } ; + - * % < > ~ ^` or there is none. A regex after a
 *   keyword such as `return /x/` is read as division, so a quote or `//` inside such
 *   a regex could make the rest of the line be misread.
 * - JSX text is not understood (the sim sources are plain .ts).
 * - An unterminated string ends at the newline; an unterminated block comment or
 *   template runs to the end of the file.
 */
function stripComments(src: string): string {
  const out: string[] = [];
  const blank = (ch: string) => (ch === "\n" ? "\n" : " ");
  const REGEX_PREV = new Set("(,=:[!&|?{};+-*%<>~^".split(""));
  const templateBraces: number[] = [];
  let mode: "code" | "template" = "code";
  let prev = "";
  let i = 0;
  const n = src.length;

  while (i < n) {
    const c = src[i];
    const d = src[i + 1];

    if (mode === "template") {
      if (c === "\\" && i + 1 < n) {
        out.push(" ", blank(d));
        i += 2;
      } else if (c === "`") {
        out.push("`");
        mode = "code";
        prev = "`";
        i++;
      } else if (c === "$" && d === "{") {
        out.push("${");
        templateBraces.push(0);
        mode = "code";
        prev = "{";
        i += 2;
      } else {
        out.push(blank(c));
        i++;
      }
      continue;
    }

    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (c === "/" && d === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      for (; i < stop; i++) out.push(blank(src[i]));
      continue;
    }
    if (c === "'" || c === '"') {
      out.push(c);
      i++;
      while (i < n && src[i] !== c && src[i] !== "\n") {
        if (src[i] === "\\" && i + 1 < n) {
          out.push(" ", blank(src[i + 1]));
          i += 2;
        } else {
          out.push(" ");
          i++;
        }
      }
      if (i < n && src[i] === c) {
        out.push(c);
        i++;
      }
      prev = c;
      continue;
    }
    if (c === "`") {
      out.push("`");
      mode = "template";
      i++;
      continue;
    }
    if (c === "/" && (prev === "" || REGEX_PREV.has(prev))) {
      out.push("/");
      i++;
      let inClass = false;
      while (i < n && src[i] !== "\n") {
        const r = src[i];
        if (r === "\\" && i + 1 < n) {
          out.push(" ", blank(src[i + 1]));
          i += 2;
          continue;
        }
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) break;
        out.push(" ");
        i++;
      }
      if (i < n && src[i] === "/") {
        out.push("/");
        i++;
      }
      prev = "/";
      continue;
    }
    if (templateBraces.length > 0) {
      const top = templateBraces.length - 1;
      if (c === "{") templateBraces[top]++;
      else if (c === "}") {
        if (templateBraces[top] === 0) {
          templateBraces.pop();
          out.push("}");
          mode = "template";
          i++;
          continue;
        }
        templateBraces[top]--;
      }
    }
    out.push(c);
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join("");
}

interface Hit {
  line: number;
  match: string;
}

/** Every match of `pattern` in the comment-stripped `src`, with 1-based line numbers. */
function scan(src: string, pattern: RegExp): Hit[] {
  const text = stripComments(src);
  const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
  const hits: Hit[] = [];
  for (const m of text.matchAll(re)) {
    const line = text.slice(0, m.index).split("\n").length;
    hits.push({ line, match: m[0] });
  }
  return hits;
}

const BANNED: ReadonlyArray<[string, RegExp]> = [
  ["Date.now", /\bDate\.now\b/],
  ["Math.random", /\bMath\.random\b/],
  ["try", /\btry\s*\{/],
  ["catch", /\bcatch\s*[({]/],
  ["throw", /\bthrow\b/],
  ["window", /\bwindow\b/],
  ["document", /\bdocument\b/],
  ["fetch", /\bfetch\s*\(/],
  ["XMLHttpRequest", /\bXMLHttpRequest\b/],
];
const SORT = /\.sort\s*\(/;

function flagged(src: string): string[] {
  return BANNED.filter(([, re]) => scan(src, re).length > 0).map(([name]) => name);
}

function listTs(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listTs(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) files.push(full);
  }
  return files.sort();
}

const simFiles = listTs(SIM_DIR).map((full) => ({
  rel: path.relative(SIM_DIR, full).split(path.sep).join("/"),
  src: fs.readFileSync(full, "utf8"),
}));

function violations(pattern: RegExp, skip: (rel: string) => boolean = () => false): string[] {
  return simFiles
    .filter((f) => !skip(f.rel))
    .flatMap((f) => scan(f.src, pattern).map((h) => `src/sim/${f.rel}:${h.line}: ${h.match}`));
}

describe("purity scanner self-check", () => {
  it("flags `try {`", () => {
    expect(flagged("function f() {\n  try {\n    g();\n  } finally {}\n}")).toContain("try");
  });

  it.each([
    "// no try/catch",
    "const entry = 1;",
    "interface Entry {\n  at: number;\n}",
    "export interface TimerRegistry {\n  take(id: number): void;\n}",
    "function retry() {}",
    "/* try { x(); } catch (e) { throw e; } */",
    "/** Must not throw. Uses no window, document or Date.now(). */",
    'const s = "throw window document";',
    "const t = 'try { } catch (e) {}';",
    "const u = `fetch(Date.now) ${count} Math.random`;",
  ])("does not flag %j", (src) => {
    expect(flagged(src)).toEqual([]);
  });

  it("does not let `//` or `/*` inside a literal hide later code", () => {
    expect(flagged('const u = "http://x"; Date.now();')).toEqual(["Date.now"]);
    expect(flagged("const u = '/* x'; Math.random();")).toEqual(["Math.random"]);
    expect(flagged("const r = /\\/\\//; fetch(r);")).toEqual(["fetch"]);
    expect(flagged("const r = /'/; throw r;")).toEqual(["throw"]);
    expect(flagged("const r = /[/]'/g; document.body;")).toEqual(["document"]);
  });

  it("scans code inside template `${ … }` and resumes after the template", () => {
    expect(flagged("const t = `a ${Date.now()} b`;")).toEqual(["Date.now"]);
    expect(flagged("const t = `a ${ {k: 1}.k } b`; window.x;")).toEqual(["window"]);
  });

  it("keeps division as code", () => {
    expect(flagged("const h = total / 2; Math.random();")).toEqual(["Math.random"]);
  });

  it("reports the source line, also after a multi-line comment", () => {
    expect(scan("/* a\n b */\nconst x = 1;\nthrow x;", /\bthrow\b/)).toEqual([{ line: 4, match: "throw" }]);
  });

  it("flags `.sort(` and not `sortEntityIds(`", () => {
    expect(scan("ids.slice().sort((a, b) => a - b);", SORT)).toHaveLength(1);
    expect(scan("sortEntityIds(ids); // .sort(", SORT)).toEqual([]);
  });
});

describe("src/sim purity (Requirements 3.4, 12.3, 12.4, 13.1)", () => {
  it("reads every .ts file under src/sim, including subdirectories", () => {
    const rels = simFiles.map((f) => f.rel);
    expect(rels).toContain("simulator.ts");
    expect(rels).toContain("ordering.ts");
    expect(rels).toContain("triggers/stateTrigger.ts");
  });

  it.each(BANNED)("contains no %s", (_name, pattern) => {
    expect(violations(pattern)).toEqual([]);
  });

  it("calls .sort( only in ordering.ts", () => {
    expect(violations(SORT, (rel) => rel === "ordering.ts")).toEqual([]);
  });

  it("sees the .sort( that ordering.ts does contain (positive control)", () => {
    expect(violations(SORT).some((v) => v.startsWith("src/sim/ordering.ts:"))).toBe(true);
  });
});
