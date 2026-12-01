// Static boundary checks for @hauntproof/validation (Decision D-1).
// Scans whatever exists under scripts/, src/ and test/, so it passes on an
// empty or partial tree and keeps guarding the package as files are added.
// All paths are normalised to "/" so the checks behave the same on Windows.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const toPosix = (p: string): string => p.replace(/\\/g, "/");

const PKG_ROOT = toPosix(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const REPO_ROOT = toPosix(resolve(PKG_ROOT, ".."));
const SELF = toPosix(fileURLToPath(import.meta.url));

/** Recursively list files under `rel` (package-relative), skipping node_modules. */
function walk(rel: string): string[] {
  const start = join(PKG_ROOT, rel);
  if (!existsSync(start)) return [];
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) visit(full);
      else out.push(toPosix(full));
    }
  };
  visit(start);
  return out.sort();
}

/** Recursively list directories under the package root, skipping node_modules. */
function walkDirs(): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".git") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        out.push(toPosix(full));
        visit(full);
      }
    }
  };
  visit(PKG_ROOT);
  return out;
}

const rel = (abs: string): string => abs.slice(PKG_ROOT.length + 1);
const isMjs = (f: string): boolean => f.endsWith(".mjs");
const isCode = (f: string): boolean => /\.(mjs|ts|mts)$/.test(f) && !f.endsWith(".d.mts");

const scriptFiles = walk("scripts");
const srcFiles = walk("src");
const testFiles = walk("test").filter((f) => f !== SELF);
const scannedCode = [...scriptFiles, ...srcFiles, ...testFiles].filter(isCode);

interface ImportRef {
  spec: string;
  line: number;
}

/** Static, side-effect, re-export, dynamic and require specifiers with their line numbers. */
function importsOf(text: string): ImportRef[] {
  const patterns = [
    /\bimport\s+(?:type\s+)?[\w*${}\s,]+?\s+from\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bexport\s+(?:type\s+)?[\w*${}\s,]+?\s+from\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']/g,
    /\brequire\s*\(\s*["']([^"']+)["']/g,
  ];
  const refs: ImportRef[] = [];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const line = text.slice(0, m.index).split("\n").length;
      refs.push({ spec: m[1] as string, line });
    }
  }
  return refs;
}

const resolveRel = (file: string, spec: string): string =>
  toPosix(resolve(dirname(file), spec));
const isRelative = (spec: string): boolean => spec.startsWith("./") || spec.startsWith("../");

/** Is `abs` a direct .mjs child of the package-relative directory `dirRel`? */
const isMjsIn = (abs: string, dirRel: string): boolean => {
  const prefix = `${PKG_ROOT}/${dirRel}/`;
  return abs.startsWith(prefix) && isMjs(abs) && !abs.slice(prefix.length).includes("/");
};

function violations(files: string[], check: (file: string, ref: ImportRef) => string | null): string[] {
  const out: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const ref of importsOf(text)) {
      const problem = check(file, ref);
      if (problem !== null) out.push(`${rel(file)}:${ref.line} imports "${ref.spec}" (${problem})`);
    }
  }
  return out;
}

describe("validation package boundaries", () => {
  it("no file POSTs to /api/states", () => {
    const found: string[] = [];
    for (const file of scannedCode) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((l, i) => {
        if (!l.includes("/api/states")) return;
        const window = lines.slice(Math.max(0, i - 3), i + 4).join("\n");
        if (/["'`]POST["'`]/.test(window)) found.push(`${rel(file)}:${i + 1}`);
      });
    }
    expect(found).toEqual([]);
  });

  it("no .mjs file imports @hauntproof/engine or a .ts file", () => {
    const mjs = [...scriptFiles, ...srcFiles, ...testFiles].filter(isMjs);
    const found = violations(mjs, (_f, { spec }) => {
      if (spec === "@hauntproof/engine" || spec.startsWith("@hauntproof/engine/")) return "engine import";
      if (spec.includes("packages/engine")) return "engine path";
      if (/\.(ts|mts|cts|tsx)$/.test(spec)) return "TypeScript import";
      return null;
    });
    expect(found).toEqual([]);
  });

  it("scripts/** import only node:*, ../src/*.mjs and ./lib/*.mjs", () => {
    const found = violations(scriptFiles.filter(isMjs), (file, { spec }) => {
      if (spec.startsWith("node:")) return null;
      if (!isRelative(spec)) return "bare specifier";
      const target = resolveRel(file, spec);
      if (isMjsIn(target, "src") || isMjsIn(target, "scripts/lib")) return null;
      return "not src/*.mjs or scripts/lib/*.mjs";
    });
    expect(found).toEqual([]);
  });

  it("src/*.mjs import only node:* and src/*.mjs", () => {
    const found = violations(srcFiles.filter(isMjs), (file, { spec }) => {
      if (spec.startsWith("node:")) return null;
      if (!isRelative(spec)) return "bare specifier";
      return isMjsIn(resolveRel(file, spec), "src") ? null : "not src/*.mjs";
    });
    expect(found).toEqual([]);
  });

  it("@hauntproof/engine is imported only by package name", () => {
    const found = violations(scannedCode, (file, { spec }) => {
      if (spec.startsWith("@hauntproof/engine/")) return "deep import into the engine";
      if (spec.includes("packages/engine")) return "path into packages/engine";
      if (isRelative(spec) && resolveRel(file, spec).startsWith(`${REPO_ROOT}/packages/engine`)) {
        return "relative path into packages/engine";
      }
      return null;
    });
    expect(found).toEqual([]);
  });

  it("no test imports scripts/run-ha.mjs", () => {
    const found = violations(testFiles.filter(isCode), (file, { spec }) => {
      const target = isRelative(spec) ? resolveRel(file, spec) : spec;
      return target.endsWith("scripts/run-ha.mjs") ? "run-ha.mjs touches Docker" : null;
    });
    expect(found).toEqual([]);
  });

  it("validation/ contains no dist/ directory", () => {
    const dists = walkDirs().filter((d) => d.endsWith("/dist")).map(rel);
    expect(dists).toEqual([]);
  });

  it("tsconfig.json is strict, no-emit, has no allowJs/checkJs and includes .ts files only", () => {
    const tsconfig = JSON.parse(readFileSync(join(PKG_ROOT, "tsconfig.json"), "utf8")) as {
      compilerOptions?: Record<string, unknown>;
      include?: string[];
    };
    const opts = tsconfig.compilerOptions ?? {};
    expect(opts.strict).toBe(true);
    expect(opts.noEmit).toBe(true);
    expect(Object.keys(opts)).not.toContain("allowJs");
    expect(Object.keys(opts)).not.toContain("checkJs");
    expect(Array.isArray(tsconfig.include) && tsconfig.include.length > 0).toBe(true);
    for (const glob of tsconfig.include ?? []) {
      expect(glob, `include glob "${glob}"`).toMatch(/\.ts$/);
    }
  });

  it("every .mjs under src/ and scripts/lib/ has a sibling .d.mts", () => {
    const mjs = [...srcFiles, ...walk("scripts/lib")].filter(isMjs);
    const missing = mjs.filter((f) => !existsSync(f.replace(/\.mjs$/, ".d.mts"))).map(rel);
    expect(missing).toEqual([]);
  });

  it("root typecheck script type-checks validation", () => {
    const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(rootPkg.scripts?.typecheck).toBe(
      "tsc --noEmit --strict && tsc --noEmit -p apps/web && tsc --noEmit -p validation",
    );
  });

  it("pure modules have no network, process, clock or randomness access", () => {
    const pure = [
      "src/scenario.mjs",
      "src/haConfig.mjs",
      "src/commandMapping.mjs",
      "src/historyScan.mjs",
      "src/simParams.ts",
      "src/normalise.ts",
      "src/comparator.ts",
      "src/verdict.ts",
      "src/reportWriter.ts",
      "src/semanticsReadme.ts",
    ];
    const banned = ["fetch(", "WebSocket", "child_process", "Date.now(", "new Date(", "Math.random("];
    const found: string[] = [];
    for (const relPath of pure) {
      const file = join(PKG_ROOT, relPath);
      if (!existsSync(file)) continue;
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((l, i) => {
          for (const b of banned) if (l.includes(b)) found.push(`${relPath}:${i + 1} uses ${b}`);
        });
    }
    expect(found).toEqual([]);
  });
});
