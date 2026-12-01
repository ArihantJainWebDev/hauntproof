// Agreement_Test (task 8.2). Requirements 1.6, 15.9, 15.10.
//
// Runs the Agreement flow once over the real `validation/` directory and checks
// every P0 Scenario: no failure belongs to it, and its Verdict is `agree`,
// `not_run` or a `disagree` with a Disagreement_Class. `runAgreement` writes
// `REPORT.md`, `summary.json` and the Sim_Side Run files; this test only reads
// the HA_Side files and checks afterwards that `ha.json`, the Raw_Capture, the
// HA_Traces and `classification.json` are byte-identical to before the run.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { runAgreement } from "../src/agreement";
import type { AgreementResult } from "../src/agreement";
import { listP0 } from "../src/scenario.mjs";

const validationDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(validationDir, "..");
const resultsDir = join(validationDir, "results");
const DISAGREEMENT_CLASSES = ["our_bug", "our_assumption", "ha_nondeterminism"];

const p0 = listP0(join(validationDir, "scenarios"));
if (!p0.ok) throw new Error(`scenarios/index.json: ${p0.error}`);
const p0Ids: string[] = p0.ids;

/** Files the Sim_Side must never write: `ha.json`, the Raw_Capture, HA_Traces and `classification.json`. */
function isHaSideFile(rel: string): boolean {
  const parts = rel.split("/");
  const name = parts[parts.length - 1].replace(/\.gz$/i, "");
  return name === "ha.json" || name === "raw-capture.json" || name === "classification.json" || parts.includes("ha-traces");
}

function hashHaSideFiles(): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        visit(full);
        continue;
      }
      const rel = relative(resultsDir, full).replace(/\\/g, "/");
      if (isHaSideFile(rel)) out.set(rel, createHash("sha256").update(readFileSync(full)).digest("hex"));
    }
  };
  visit(resultsDir);
  return out;
}

/** Failures that name the Scenario id as a whole token (so `s2` never matches `s2-single`). */
function failuresOf(id: string, failures: string[]): string[] {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^\\w-])${escaped}([^\\w-]|$)`);
  return failures.filter((f) => re.test(f));
}

let result: AgreementResult;
let before: Map<string, string>;
let after: Map<string, string>;

beforeAll(() => {
  before = hashHaSideFiles();
  result = runAgreement({ validationDir, repoRoot });
  after = hashHaSideFiles();
});

describe("Agreement_Test", () => {
  it("has no failures", () => {
    expect(result.failures).toEqual([]);
  });

  it("never edits ha.json, raw-capture.json, HA_Traces or classification.json", () => {
    expect([...after.entries()]).toEqual([...before.entries()]);
  });

  it("returns one Verdict per P0 Scenario", () => {
    expect(result.verdicts.map((v) => v.id)).toEqual(p0Ids);
  });
});

for (const id of p0Ids) {
  describe(`Agreement_Test: ${id}`, () => {
    it("has no failures for this Scenario", () => {
      expect(failuresOf(id, result.failures)).toEqual([]);
      expect(result.failures).toEqual([]);
    });

    it("is agree, not_run or a classified disagree", () => {
      const v = result.verdicts.find((x) => x.id === id);
      expect(v).toBeDefined();
      if (v === undefined) return;
      if (v.verdict === "not_run") {
        console.log(`${id}: not_run (no completed HA Run with the current Scenario_Hash)`);
        return;
      }
      if (v.verdict === "disagree") {
        expect(v.classification).toBeDefined();
        expect(DISAGREEMENT_CLASSES).toContain(v.classification?.class);
        return;
      }
      expect(v.verdict).toBe("agree");
    });
  });
}
