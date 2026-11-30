/// <reference types="node" />
/**
 * Claims policy (task 9.6). Requirement 11.3: no string the explorer produces says
 * "safe", "proves", "proven" or "guaranteed".
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { explore } from "../../src/explore/explore";
import { replay } from "../../src/explore/replay";
import { stripComments } from "../env/helpers/stripComments";
import { LIGHT, luxLoopIr, luxLoopLayout, monitorsFor, slowedLuxLoopIr } from "./helpers/houses";

const FORBIDDEN = /\b(safe|proves|proven|guaranteed)\b/i;
const DIR = fileURLToPath(new URL("../../src/explore/", import.meta.url));

/**
 * String and template literal texts of a source file. stripComments blanks literal
 * contents and whole comments but keeps quote characters, so a quote pair with only
 * blanks between it in the stripped text marks a literal; its text is read from the raw
 * source at the same positions.
 */
function literals(raw: string): string[] {
  const code = stripComments(raw);
  const out: string[] = [];
  for (const m of code.matchAll(/"[ ]*"|'[ ]*'|`[^`]*`/g)) out.push(raw.slice(m.index, m.index + m[0].length));
  return out;
}

describe("claims policy (Req 11.3)", () => {
  it("finds the literals of a sample source", () => {
    expect(literals('const a = "it is safe"; // "comment"\nconst b = `t ${a} u`;')).toEqual(['"it is safe"', "`t ${a} u`"]);
  });

  it("no string literal in src/explore uses a forbidden word", () => {
    const bad: string[] = [];
    for (const name of fs.readdirSync(DIR).filter((n) => n.endsWith(".ts"))) {
      for (const lit of literals(fs.readFileSync(path.join(DIR, name), "utf8"))) {
        if (FORBIDDEN.test(lit)) bad.push(`${name}: ${lit}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("no title, sentence or error message the explorer produces uses a forbidden word", () => {
    const texts: string[] = [];
    const lux = explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout() });
    const slowIr = slowedLuxLoopIr();
    const slow = explore({
      ir: slowIr,
      monitors: monitorsFor(`THE HOUSE SHALL NOT ${LIGHT} FLIP MORE THAN 10 TIMES IN 1 minute`, slowIr, luxLoopLayout()),
      layout: luxLoopLayout(),
    });
    for (const out of [lux, slow]) {
      if (!out.ok) throw new Error("explore failed");
      for (const f of out.result.findings) texts.push(f.title, f.violation.sentence);
    }
    const badBudget = explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), options: { budget: { seed: 0.5 } } });
    texts.push(JSON.stringify(badBudget));
    for (const path of ["", "fcx1|1|A|k", "fcx1|1:x|A|k"]) {
      const r = replay({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout(), seed: 1, path });
      if (!r.ok) texts.push(r.error.message);
    }
    expect(texts.length).toBeGreaterThan(4);
    expect(texts.filter((t) => FORBIDDEN.test(t))).toEqual([]);
  });
});
