// scripts/scan-results.mjs
// Results_Scan over validation/results/ (Requirement 17.6). Lists file names only, never
// the matched text. Exit 1 on a match; a missing results directory is a clean pass.
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resultsScan } from "../src/secrets.mjs";

const VALIDATION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RESULTS_DIR = resolve(VALIDATION_DIR, "results");

const found = resultsScan(RESULTS_DIR);
if (found.length === 0) {
  console.log("results scan: no Token_Like_String under validation/results/");
} else {
  console.error(`results scan: ${found.length} file(s) hold a Token_Like_String:`);
  for (const { file } of found) {
    console.error(`  ${relative(VALIDATION_DIR, file).split("\\").join("/")}`);
  }
  process.exitCode = 1;
}
