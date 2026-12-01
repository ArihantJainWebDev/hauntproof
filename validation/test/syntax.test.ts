// Syntax check for every .mjs under scripts/ and src/ (they are not covered by
// tsc). Runs `node --check` on whatever exists, so an empty tree passes.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const toPosix = (p: string): string => p.replace(/\\/g, "/");
const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function mjsUnder(rel: string): string[] {
  const start = join(PKG_ROOT, rel);
  if (!existsSync(start)) return [];
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (name.endsWith(".mjs")) out.push(full);
    }
  };
  visit(start);
  return out.sort();
}

describe("validation .mjs syntax", () => {
  it("node --check passes for every .mjs under scripts/ and src/", () => {
    const failures: string[] = [];
    for (const file of [...mjsUnder("scripts"), ...mjsUnder("src")]) {
      const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
      if (r.status !== 0) {
        const name = toPosix(file).slice(toPosix(PKG_ROOT).length + 1);
        failures.push(`${name}: ${(r.stderr || r.error?.message || "").trim()}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
