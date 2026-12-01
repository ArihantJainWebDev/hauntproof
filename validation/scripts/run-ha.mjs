// scripts/run-ha.mjs
// `pnpm --filter @hauntproof/validation ha:run <id | all>` (Requirements 1.7, 1.8, 13.1).
// Thin CLI over runScenarioOnHa: valid ids come from scenarios/index.json (listP0); `all`
// runs each P0 id in order. Prints one redacted line per Run (path, status, reason) and
// exits 1 when any Run failed. A missing or unknown argument prints usage and starts no Docker.
// The only script that touches Docker, the network or the HA_Token; never imported by a test.
import { execFile } from "node:child_process";
import { relative } from "node:path";
import { promisify } from "node:util";
import { listP0 } from "../src/scenario.mjs";
import { redact } from "../src/secrets.mjs";
import { readEnv } from "./lib/env.mjs";
import { VALIDATION_DIR, runScenarioOnHa } from "./lib/orchestrate.mjs";

/** Redact with every Token_Like_String and the HA_Token currently in `.env` (onboarding may write it mid-run). */
function safe(/** @type {string} */ text) {
  let token;
  try {
    token = readEnv().HP_HA_TOKEN;
  } catch {
    token = undefined;
  }
  return redact(text, token);
}

const list = listP0();
if (!list.ok) {
  console.error(safe(`ha:run: cannot read the P0 Scenario list: ${list.error}`));
  process.exit(1);
}
const ids = list.ids;
const arg = process.argv[2];
const usage = `usage: node scripts/run-ha.mjs <${[...ids, "all"].join(" | ")}>`;

if (process.argv.length !== 3 || arg === undefined || (arg !== "all" && !ids.includes(arg))) {
  const why =
    arg === undefined
      ? ""
      : process.argv.length !== 3
        ? "ha:run: expected exactly one argument\n"
        : `ha:run: unknown scenario "${arg}"\n`;
  console.error(safe(`${why}${usage}`));
  process.exit(2);
}

const toRun = arg === "all" ? ids : [arg];
const deps = {
  execFile: promisify(execFile),
  fetch: globalThis.fetch,
  WebSocket: globalThis.WebSocket,
  now: () => Date.now(),
};

let failed = false;
for (const id of toRun) {
  let line;
  try {
    const r = await runScenarioOnHa(id, deps);
    const where = r.runDir ? relative(VALIDATION_DIR, r.runDir).split("\\").join("/") : "(no run directory)";
    line = `${id}: ${where} ${r.status}${r.reason ? ` - ${r.reason}` : ""}`;
    if (r.status !== "completed" || !r.ok) failed = true;
  } catch (e) {
    failed = true;
    line = `${id}: (no run directory) failed - ${e instanceof Error ? e.message : String(e)}`;
  }
  console.log(safe(line));
}
process.exitCode = failed ? 1 : 0;
