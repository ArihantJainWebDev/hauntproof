// scripts/scan-history.mjs
// Secret-scan command (Requirement 17.12, 17.13): searches the current files under
// `validation/results/` (`git ls-files -- validation/results`) and their git history
// (`git log -p --all -- validation/results`) for Token_Like_Strings, then writes
// validation/secret-scan.json with the command, the ISO scan date and the result.
// Output names commits and files only, never the matched text. Exit 1 on a match or error.
import { execFile } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  HISTORY_COMMAND,
  WORKING_TREE_COMMAND,
  buildSecretScanRecord,
  filterFilesToPrefix,
  scanResultsHistory,
  scanWorkingTree,
} from "../src/historyScan.mjs";
import { stableStringify } from "../src/runRecord.mjs";

const run = promisify(execFile);
const VALIDATION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(VALIDATION_DIR, "..");
const OUT_FILE = join(VALIDATION_DIR, "secret-scan.json");
/** `git log -p --all -- validation/results` can be large. */
const MAX_BUFFER = 1024 * 1024 * 1024;

/**
 * @param {readonly string[]} command  ["git", ...args]
 * @returns {Promise<string>}
 */
async function git(command) {
  const [file, ...args] = command;
  const { stdout } = await run(file ?? "git", args, {
    cwd: REPO_ROOT,
    maxBuffer: MAX_BUFFER,
    encoding: "utf8",
    windowsHide: true,
  });
  return stdout;
}

async function main() {
  const listed = filterFilesToPrefix(
    (await git(WORKING_TREE_COMMAND)).split(/\r?\n/).filter((l) => l.length > 0),
  );
  /** @type {Array<{ file: string, text: string }>} */
  const entries = [];
  /** @type {string[]} */
  const unreadable = [];
  for (const file of listed) {
    try {
      const path = join(REPO_ROOT, file);
      if (!statSync(path).isFile()) continue;
      entries.push({ file, text: readFileSync(path, "utf8") });
    } catch {
      unreadable.push(file);
    }
  }
  const workingTree = scanWorkingTree(entries);
  const history = scanResultsHistory(await git(HISTORY_COMMAND));
  const record = buildSecretScanRecord({
    scanDateIso: new Date().toISOString(),
    workingTree,
    unreadable,
    history,
  });
  writeFileSync(OUT_FILE, stableStringify(record));

  console.log(`secret scan: ${WORKING_TREE_COMMAND.join(" ")} (${entries.length} files), ${HISTORY_COMMAND.join(" ")}`);
  if (unreadable.length > 0) console.log(`unreadable tracked files: ${unreadable.length}`);
  console.log(`matches: ${record.matchCount}; wrote ${OUT_FILE}`);
  if (record.matchCount > 0) {
    for (const where of record.locations) console.log(`  Token_Like_String in ${where}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  // Report the error kind only: git stderr could echo repository content.
  const code = e && typeof e === "object" && "code" in e ? String(e.code) : "unknown";
  console.error(`secret scan failed (${code})`);
  process.exitCode = 1;
});
