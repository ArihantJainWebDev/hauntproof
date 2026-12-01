// Unit tests for the git-history secret scan (task 5.3 scope; task 5.6 adds more cases here).
// Requirements: 17.12, 17.13.
// The scan covers `validation/results/` only (current files and their history).
// Tokens are assembled at runtime so this file holds no Token_Like_String literal.
// No test runs git against the real repository.
import { describe, expect, it } from "vitest";
import {
  HISTORY_COMMAND,
  RESULTS_PATHSPEC,
  WORKING_TREE_COMMAND,
  buildSecretScanRecord,
  filterFilesToPrefix,
  scanGitText,
  scanResultsHistory,
} from "../src/historyScan.mjs";

/** The deliberate fake token that test sources and `.kiro/` contain. */
const FAKE_TOKEN = ["ey", "IiOiIifQ", ".A.A"].join("");

function diffSection(path: string, addedLine: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "index 0000000..1111111",
    "--- /dev/null",
    `+++ b/${path}`,
    "@@ -0,0 +1 @@",
    `+${addedLine}`,
  ].join("\n");
}

function commit(sha: string, ...sections: string[]): string {
  return [`commit ${sha}`, "Author: A <a@example.invalid>", "Date:   Mon Jan 1 00:00:00 2024 +0000", "", "    msg", "", ...sections].join("\n");
}

describe("history secret scan scope (validation/results/ only)", () => {
  it("both git commands carry the `-- validation/results` pathspec", () => {
    expect(RESULTS_PATHSPEC).toBe("validation/results");
    expect(WORKING_TREE_COMMAND).toEqual(["git", "ls-files", "--", "validation/results"]);
    expect(HISTORY_COMMAND).toEqual(["git", "log", "-p", "--all", "--", "validation/results"]);
    const record = buildSecretScanRecord({
      scanDateIso: "2024-01-01T00:00:00.000Z",
      workingTree: { matchCount: 0, locations: [] },
      history: { matchCount: 0, locations: [] },
    });
    expect(record.gitCommands).toEqual([
      "git ls-files -- validation/results",
      "git log -p --all -- validation/results",
    ]);
  });

  it("the fake token in test sources and .kiro/ does not fail the scan; in validation/results/ it is reported", () => {
    const outOfScope = commit(
      "aaaaaaa1",
      diffSection("validation/test/secrets.test.ts", `const t = "${FAKE_TOKEN}";`),
      diffSection(".kiro/specs/ha-agreement/tasks.meta.json", `"x": "${FAKE_TOKEN}"`),
    );
    // The unscoped scan would see both tokens; the results-only scope sees none.
    expect(scanGitText(outOfScope).matchCount).toBe(2);
    expect(scanResultsHistory(outOfScope)).toEqual({ matchCount: 0, locations: [] });

    const mixed = [
      outOfScope,
      commit("bbbbbbb2", diffSection("validation/results/s1/run-1/ha.json", `"token": "${FAKE_TOKEN}"`)),
    ].join("\n");
    const result = scanResultsHistory(mixed);
    expect(result).toEqual({ matchCount: 1, locations: ["bbbbbbb2:validation/results/s1/run-1/ha.json"] });
    expect(JSON.stringify(result)).not.toContain(FAKE_TOKEN);
  });

  it("the working-tree file filter keeps only files under validation/results/", () => {
    expect(
      filterFilesToPrefix([
        "validation/test/secrets.test.ts",
        ".kiro/specs/ha-agreement/tasks.meta.json",
        "validation/results/s1/run-1/ha.json",
        "validation/resultsX/a.json",
      ]),
    ).toEqual(["validation/results/s1/run-1/ha.json"]);
  });
});

/** A diff section that deletes `removedLine` from an existing file. */
function removalSection(path: string, removedLine: string, keptLine: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "index 2222222..3333333 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,2 +1 @@",
    `-${removedLine}`,
    ` ${keptLine}`,
  ].join("\n");
}

describe("history secret scan over synthetic git log -p text", () => {
  const RESULTS_FILE = "validation/results/s2/run-3/ha-trace.json";

  it("a token in a removed line of a validation/results/ file is reported with its commit", () => {
    const text = [
      commit("ccccccc3", removalSection(RESULTS_FILE, `"auth": "${FAKE_TOKEN}",`, `"ok": true`)),
      commit("ddddddd4", diffSection("validation/results/s2/run-3/sim.json", `"ok": true`)),
    ].join("\n");
    const result = scanResultsHistory(text);
    expect(result).toEqual({ matchCount: 1, locations: [`ccccccc3:${RESULTS_FILE}`] });
    expect(JSON.stringify(result)).not.toContain(FAKE_TOKEN);
  });

  it("clean git log -p text reports zero matches", () => {
    const text = [
      commit("eeeeeee5", diffSection(RESULTS_FILE, `"state": "on"`)),
      commit("fffffff6", removalSection(RESULTS_FILE, `"state": "on"`, `"lastChanged": "2024-01-01T00:00:00Z"`)),
    ].join("\n");
    expect(scanResultsHistory(text)).toEqual({ matchCount: 0, locations: [] });
    expect(scanResultsHistory("")).toEqual({ matchCount: 0, locations: [] });
  });

  it("the scan record holds the command, date and result and no matched text", () => {
    const history = scanResultsHistory(
      commit("ccccccc3", removalSection(RESULTS_FILE, `"auth": "${FAKE_TOKEN}",`, `"ok": true`)),
    );
    const record = buildSecretScanRecord({
      scanDateIso: "2024-02-03T04:05:06.000Z",
      workingTree: { matchCount: 0, locations: [] },
      history,
    });
    expect(record.command).toBe("node scripts/scan-history.mjs");
    expect(record.gitCommands).toEqual([
      "git ls-files -- validation/results",
      "git log -p --all -- validation/results",
    ]);
    expect(record.scanDateIso).toBe("2024-02-03T04:05:06.000Z");
    expect(record.matchCount).toBe(1);
    expect(record.locations).toEqual([`ccccccc3:${RESULTS_FILE}`]);
    expect(record.history).toEqual({ matchCount: 1, locations: [`ccccccc3:${RESULTS_FILE}`] });
    expect(JSON.stringify(record)).not.toContain(FAKE_TOKEN);
  });
});
