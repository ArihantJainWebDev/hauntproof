// scripts/claims-check.mjs
// Claims check (Requirements 16.3, 16.4, 16.8): compares the agreement numbers in the
// repository README and the apps/web/src trust strip with validation/summary.json.
// Reads files only (never writes). Prints each mismatch and exits 1 on any.
// A missing summary.json is treated as no Scenario having 3 completed Runs.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkClaims } from "../src/claims.mjs";

const VALIDATION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(VALIDATION_DIR, "..");
const WEB_SRC = join(REPO_ROOT, "apps", "web", "src");
const SUMMARY_PATH = join(VALIDATION_DIR, "summary.json");
const TEXT_EXT = /\.(?:[cm]?[jt]sx?|html?|css|md|json|svg)$/i;

/** @param {string} p */
const repoRel = (p) => relative(REPO_ROOT, p).split("\\").join("/");

/** @returns {{ file: string, text: string } | null} */
function readReadme() {
  const name = readdirSync(REPO_ROOT).find((n) => n.toLowerCase() === "readme.md");
  if (!name) return null;
  const full = join(REPO_ROOT, name);
  return { file: repoRel(full), text: readFileSync(full, "utf8") };
}

/** @param {string} dir @returns {{ file: string, text: string }[]} */
function readTextTree(dir) {
  if (!existsSync(dir)) return [];
  /** @type {{ file: string, text: string }[]} */
  const out = [];
  const visit = (d) => {
    for (const name of readdirSync(d).sort()) {
      if (name === "node_modules") continue;
      const full = join(d, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (TEXT_EXT.test(name)) out.push({ file: repoRel(full), text: readFileSync(full, "utf8") });
    }
  };
  visit(dir);
  return out;
}

function readSummary() {
  if (!existsSync(SUMMARY_PATH)) return { summary: null, note: "validation/summary.json absent" };
  try {
    return { summary: JSON.parse(readFileSync(SUMMARY_PATH, "utf8")), note: null };
  } catch (err) {
    return { summary: null, note: `validation/summary.json unreadable: ${err instanceof Error ? err.message : String(err)}` };
  }
}

const { summary, note } = readSummary();
if (note) console.log(`claims check: ${note}; treated as no Scenario with 3 completed Runs`);

const result = checkClaims({ readme: readReadme(), trustStripSources: readTextTree(WEB_SRC), summary });

if (result.ok) {
  console.log(`claims check: ${result.statements.length} agreement statement(s) found, no mismatch`);
} else {
  console.error(`claims check: ${result.mismatches.length} mismatch(es):`);
  for (const m of result.mismatches) {
    console.error(`  ${m.file}:${m.line}: "${m.statement}": ${m.message}`);
  }
  process.exitCode = 1;
}
