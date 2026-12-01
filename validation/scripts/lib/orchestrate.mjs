// scripts/lib/orchestrate.mjs
// HA_Side: the full HA Run sequence for one Scenario (design "Data flow and the HA_Run_File").
// `scripts/run-ha.mjs` is a thin CLI over `runScenarioOnHa`.
//
// Sequence: loadScenario -> toEnvCommands (an error value: no Run directory, no container) ->
// nextRunDir -> resolveDigest -> renderHaConfig (an error value: no container) -> write
// `scenario/` and `generated/` -> startContainer on a fresh `ha-runtime/<scenario>/run-<n>/config`
// -> waitForOnboarding -> onboard -> requireToken -> waitForReady (HA_Version) -> list automations
// -> enableAutomations (`automations_not_on`: no Capture, no stimulus) -> Capture subscribe ->
// runSchedule -> stop the Capture -> fetchTraces -> teardown in `finally` (Safety_Stop, then
// stopContainer) -> `raw-capture.json`, `ha-traces/` and `ha.json`.
//
// Every Run_Record file goes through `writeRunFile` (stable keys, Secret_Check, gzip > 1 MB). A
// `secret_in:<name>` result fails the Run with the file name. A failed Run still writes `ha.json`
// once its run directory exists (Requirement 13.4). Expected failures are values; an unexpected
// exception fails the Run with a redacted reason and teardown still runs.
//
// The HA_Token is read from `validation/.env` (`requireToken`), used only in memory, and never
// written to a Run file or printed: every console line passes through `redact` with every
// secret seen in this Run.
//
// All deps are injectable (`execFile`, `fetch`, `WebSocket`, `now`, `sleep`, `log`, dirs) so tests
// run with fakes; the defaults are the real ones.

import { execFile as nodeExecFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { toEnvCommands } from "../../src/commandMapping.mjs";
import { renderHaConfig } from "../../src/haConfig.mjs";
import { HA_RUN_SCHEMA, nextRunDir, stableStringify, writeRunFile } from "../../src/runRecord.mjs";
import { SCENARIOS_DIR, loadScenario } from "../../src/scenario.mjs";
import { redact, scanText } from "../../src/secrets.mjs";
import { openCapture } from "./capture.mjs";
import { resolveDigest, startContainer, stopContainer, waitForOnboarding, waitForReady } from "./docker.mjs";
import { enableAutomations, runSchedule, safetyStop } from "./driver.mjs";
import { readEnv, requireToken, writeEnvVar } from "./env.mjs";
import { onboard } from "./onboard.mjs";
import { HA_TRACES_DIR, countTriggered, fetchTraces } from "./traces.mjs";
import { openWsClient } from "./wsClient.mjs";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/** `validation/` (scripts/lib -> validation). */
export const VALIDATION_DIR = resolve(MODULE_DIR, "..", "..");
/** Run_Records: `validation/results/<scenario>/run-<n>/`. */
export const DEFAULT_RESULTS_DIR = join(VALIDATION_DIR, "results");
/** Fresh HA config + `.storage` per Run (gitignored). */
export const DEFAULT_RUNTIME_ROOT = join(VALIDATION_DIR, "ha-runtime");
/** Repository root, for `git rev-parse HEAD`. */
export const DEFAULT_REPO_ROOT = resolve(VALIDATION_DIR, "..");
/** Loopback REST endpoint (Requirement 2.5). */
export const DEFAULT_BASE_URL = "http://127.0.0.1:8123";
/** Startup timeout for each readiness phase (Requirement 2.6). */
export const DEFAULT_STARTUP_TIMEOUT_MS = 180_000;

/** Run_Record names, relative to the run directory (`ha.json` `files`). */
export const RUN_FILES = Object.freeze({
  haJson: "ha.json",
  rawCapture: "raw-capture.json",
  haTraces: `${HA_TRACES_DIR}/`,
  generated: "generated/",
  scenario: "scenario/",
});

/** Read-only state list (GET only; the harness never writes states, Requirement 7.3). */
const STATES_PATH = "/api/states";

const GIT_COMMIT_RE = /^[0-9a-f]{40,64}$/;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Code-unit order, independent of locale. @param {string} a @param {string} b */
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {Record<string, any>} [deps] */
function resolveDeps(deps = {}) {
  const sleep =
    deps.sleep ??
    ((/** @type {number} */ ms, /** @type {AbortSignal | undefined} */ signal) =>
      new Promise((r) => {
        const t = setTimeout(r, ms);
        signal?.addEventListener("abort", () => {
          clearTimeout(t);
          r(undefined);
        });
      }));
  return {
    execFile: deps.execFile ?? promisify(nodeExecFile),
    fetch: deps.fetch ?? globalThis.fetch,
    WebSocket: deps.WebSocket ?? globalThis.WebSocket,
    now: deps.now ?? (() => Date.now()),
    sleep,
    log: deps.log ?? ((/** @type {string} */ line) => console.log(line)),
    scenariosDir: deps.scenariosDir ?? SCENARIOS_DIR,
    resultsDir: deps.resultsDir ?? DEFAULT_RESULTS_DIR,
    runtimeRoot: deps.runtimeRoot ?? DEFAULT_RUNTIME_ROOT,
    repoRoot: deps.repoRoot ?? DEFAULT_REPO_ROOT,
    envPath: deps.envPath,
    baseUrl: deps.baseUrl,
    wsUrl: deps.wsUrl,
    startupTimeoutMs:
      typeof deps.startupTimeoutMs === "number" && deps.startupTimeoutMs > 0
        ? deps.startupTimeoutMs
        : DEFAULT_STARTUP_TIMEOUT_MS,
    pollMs: deps.pollMs,
    wsTimeoutMs: deps.wsTimeoutMs,
    nodeVersion: deps.nodeVersion ?? process.version,
  };
}

/** `http://host:port` -> `ws://host:port/api/websocket` (https -> wss). @param {string} baseUrl */
function wsUrlFor(baseUrl) {
  return `${baseUrl.replace(/\/+$/, "").replace(/^http/, "ws")}/api/websocket`;
}

/** @param {unknown} e */
function errorText(e) {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  return "unknown error";
}

/**
 * `GET /api/states`, filtered to `automation.*`, with each entity's item id (`attributes.id`).
 * @param {ReturnType<typeof resolveDeps>} d
 * @param {string} baseUrl
 * @param {string} token
 * @returns {Promise<{ ok: true, automations: { entityId: string, itemId: string | null }[] } | { ok: false, reason: string }>}
 */
async function listAutomations(d, baseUrl, token) {
  /** @type {any} */
  let res;
  try {
    res = await d.fetch(`${baseUrl}${STATES_PATH}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
  } catch {
    return { ok: false, reason: "automations:list_connection_failed" };
  }
  if (!(res.status >= 200 && res.status < 300)) return { ok: false, reason: `automations:list_http_${res.status}` };
  /** @type {unknown} */
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, reason: "automations:list_not_json" };
  }
  if (!Array.isArray(body)) return { ok: false, reason: "automations:list_not_a_list" };
  const automations = body
    .filter(isRecord)
    .filter((s) => typeof s.entity_id === "string" && s.entity_id.startsWith("automation."))
    .map((s) => {
      const attrs = isRecord(s.attributes) ? s.attributes : {};
      return {
        entityId: /** @type {string} */ (s.entity_id),
        itemId: typeof attrs.id === "string" && attrs.id !== "" ? attrs.id : null,
      };
    })
    .sort((a, b) => byCodeUnit(a.entityId, b.entityId));
  return { ok: true, automations };
}

/**
 * Run one Scenario on a fresh HA_Instance and write its HA-side Run_Record.
 *
 * @param {string} id Scenario id (one of `listP0()`)
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ok: boolean, scenarioId: string, run: number | null, runDir: string | null,
 *   status: "completed" | "failed", reason: string | null, haJsonPath?: string, error?: unknown }>}
 *   (see `RunScenarioResult` in the sibling declaration file)
 */
export async function runScenarioOnHa(id, deps) {
  const d = resolveDeps(deps);

  /** Every secret seen in this Run; console lines and Run files are checked against each. */
  /** @type {string[]} */
  const secrets = [];
  const env = readEnv(d.envPath === undefined ? {} : { envPath: d.envPath });
  if (env.HP_HA_TOKEN !== undefined) secrets.push(env.HP_HA_TOKEN);

  /** @param {string} text */
  const clean = (text) => {
    let t = redact(String(text));
    for (const s of secrets) t = redact(t, s);
    return t;
  };
  /** @param {string} line */
  const say = (line) => d.log(clean(`[ha:${id}] ${line}`));

  // 1. Definition and Command_Mapping: an error here starts no Run (Requirement 6.10).
  const loaded = loadScenario(id, d.scenariosDir);
  if (!loaded.ok) {
    const reason = clean(`scenario:${loaded.error}`);
    say(`not started: ${reason}`);
    return { ok: false, scenarioId: id, run: null, runDir: null, status: "failed", reason };
  }
  const def = loaded.def;
  const mapped = toEnvCommands(def);
  if (!mapped.ok) {
    const e = mapped.error;
    const detail = e.code === "unmapped_stimulus" ? ` ${stableStringify(e.stimulus).trim().replace(/\s+/g, " ")}` : "";
    const reason = clean(`mapping:${e.code}${detail}`);
    say(`not started: ${reason}`);
    return { ok: false, scenarioId: id, run: null, runDir: null, status: "failed", reason, error: e };
  }

  // 2. Reserve the run directory; from here on `ha.json` is always written.
  const reserved = nextRunDir(d.resultsDir, id);
  if (!reserved.ok) {
    const reason = clean(`run_dir:${reserved.reason}`);
    say(`not started: ${reason}`);
    return { ok: false, scenarioId: id, run: null, runDir: null, status: "failed", reason };
  }
  const { run, dir: runDir } = reserved;
  say(`run-${run} -> ${runDir}`);

  /** @type {import("../../src/runRecord.mjs").HaRunFile} */
  const record = {
    schema: HA_RUN_SCHEMA,
    scenarioId: id,
    run,
    scenarioSha256: def.scenarioSha256,
    status: "completed",
    statusReason: null,
    nodeVersion: d.nodeVersion,
    warnings: [],
    files: {
      rawCapture: RUN_FILES.rawCapture,
      haTraces: RUN_FILES.haTraces,
      generated: RUN_FILES.generated,
      scenario: RUN_FILES.scenario,
    },
  };
  /** @type {string[]} */
  const warnings = [];
  const warn = (/** @type {string} */ text) => warnings.push(clean(text));

  /**
   * Mark the Run failed. The first reason wins, except a `secret_in:` reason, which always
   * replaces it (the earlier reason moves to the warnings).
   * @param {string} reason
   */
  const fail = (reason) => {
    const r = clean(reason);
    if (record.status === "failed") {
      if (r.startsWith("secret_in:") && !String(record.statusReason).startsWith("secret_in:")) {
        warn(`earlier failure: ${record.statusReason}`);
        record.statusReason = r;
      } else {
        warn(`also failed: ${r}`);
      }
      return;
    }
    record.status = "failed";
    record.statusReason = r;
  };

  /**
   * Write one Run_Record file through the Shared write path; a Secret_Check match fails the Run.
   * @param {string} name
   * @param {unknown} content
   * @returns {import("../../src/runRecord.mjs").WriteRunFileResult}
   */
  const put = (name, content) => {
    const token = secrets[secrets.length - 1];
    // Older secrets of this Run (for example a token from an earlier container) are checked too.
    for (const s of secrets.slice(0, -1)) {
      /** @type {string} */
      let text;
      try {
        text = typeof content === "string" ? content : stableStringify(content);
      } catch {
        break;
      }
      if (scanText(text, s).match) {
        fail(`secret_in:${name}`);
        return { ok: false, reason: `secret_in:${name}` };
      }
    }
    const w = writeRunFile(runDir, name, content, token === undefined ? {} : { token });
    if (!w.ok) fail(w.reason.startsWith("secret_in:") ? w.reason : `write:${w.reason}`);
    return w;
  };

  const baseUrl = String(d.baseUrl ?? env.HP_HA_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const wsUrl = d.wsUrl ?? wsUrlFor(baseUrl);
  const dockerDeps = {
    execFile: d.execFile,
    fetch: d.fetch,
    now: d.now,
    sleep: d.sleep,
    baseUrl,
    ...(d.envPath === undefined ? {} : { envPath: d.envPath }),
    ...(d.pollMs === undefined ? {} : { pollMs: d.pollMs }),
  };
  const driverDeps = { fetch: d.fetch, now: d.now, sleep: d.sleep };

  /** @type {string | null} */
  let containerId = null;
  /** @type {import("./driver.mjs").DriverContext | null} */
  let ctx = null;
  /** @type {import("./capture.mjs").CaptureHandle | null} */
  let capture = null;
  /** @type {import("./wsClient.mjs").WsClient | null} */
  let traceClient = null;
  let safetyRecorded = false;
  /** @type {import("../../src/runRecord.mjs").RawCapture | null} */
  let rawCapture = null;
  /** @type {import("./traces.mjs").FetchedTrace[]} */
  let traces = [];

  /**
   * The container part of the Run. Every early `return` is an expected failure already
   * recorded with `fail`; teardown and the Run_Record writes follow in the caller.
   * @returns {Promise<void>}
   */
  const body = async () => {
    // Git commit at Run time (Requirement 12.3).
    try {
      const r = await d.execFile("git", ["rev-parse", "HEAD"], { cwd: d.repoRoot, windowsHide: true });
      const commit = String(r?.stdout ?? "").trim();
      if (GIT_COMMIT_RE.test(commit)) record.gitCommit = commit;
      else warn("git: rev-parse HEAD returned no commit");
    } catch {
      warn("git: rev-parse HEAD failed");
    }

    // 3. Image_Digest (Requirements 2.1, 2.2, 2.4).
    const digest = await resolveDigest(env, dockerDeps);
    if (!digest.ok) {
      fail(digest.reason);
      return;
    }
    record.imageDigest = digest.digest;
    say(`image digest ${digest.digest} (${digest.source})`);

    // 4. Generated_HA_Config: an error value starts no container (Requirement 6.10).
    const rendered = renderHaConfig(def);
    if (!rendered.ok) {
      const e = rendered.error;
      fail(`ha_config:${e.code}:${e.code === "missing_helper" ? e.role : e.param}`);
      return;
    }
    const config = rendered.config;
    /** @type {Record<string, string>} */
    const configFiles = {
      "configuration.yaml": config.configurationYaml,
      "automations.yaml": config.automationsYaml,
    };
    if (config.sensorReporterYaml !== undefined) configFiles["sensor_reporter.yaml"] = config.sensorReporterYaml;

    // Copies of the Scenario_Definition files (exact bytes) and the Generated_HA_Config.
    /** @type {string} */
    let jsonText;
    try {
      jsonText = readFileSync(join(d.scenariosDir, `${id}.json`), "utf8");
    } catch {
      fail("scenario:copy_failed");
      return;
    }
    put(`${RUN_FILES.scenario}${id}.json`, jsonText);
    put(`${RUN_FILES.scenario}${id}.yaml`, def.automationsYaml);
    for (const [name, text] of Object.entries(configFiles)) put(`${RUN_FILES.generated}${name}`, text);
    if (record.status === "failed") return;

    // 5. Fresh container on a new runtime directory (Requirement 3.6).
    const runtimeDir = join(d.runtimeRoot, id, `run-${run}`, "config");
    const started = await startContainer(runtimeDir, digest.digest, { ...dockerDeps, configFiles });
    if (!started.ok) {
      fail(started.reason);
      return;
    }
    containerId = started.containerId;
    say("container started");

    // 6. Readiness, onboarding, token, HA_Version (Requirements 2.3, 2.6, 3.8, 17.2).
    const onboarding = await waitForOnboarding(d.startupTimeoutMs, dockerDeps);
    if (!onboarding.ok) {
      fail(onboarding.reason);
      return;
    }
    const ob = await onboard(
      { baseUrl, wsUrl, ...(d.envPath === undefined ? {} : { envPath: d.envPath }) },
      { fetch: d.fetch, WebSocket: d.WebSocket, writeEnvVar },
    );
    if (ob.ok) secrets.push(ob.token);
    if (!ob.ok) {
      fail(ob.reason);
      return;
    }
    const tok = requireToken(d.envPath === undefined ? {} : { envPath: d.envPath });
    if (!tok.ok) {
      say(`missing variable ${tok.missing} in validation/.env`);
      fail(`missing:${tok.missing}`);
      return;
    }
    const token = tok.token;
    if (!secrets.includes(token)) secrets.push(token);
    else {
      // Keep the token in use last, so `put` passes it to `writeRunFile`.
      secrets.splice(secrets.indexOf(token), 1);
      secrets.push(token);
    }
    ctx = { baseUrl, token };
    say("onboarded");

    const ready = await waitForReady(d.startupTimeoutMs, { ...dockerDeps, token });
    if (!ready.ok) {
      fail(ready.reason);
      return;
    }
    record.haVersion = ready.haVersion;
    say(`HA ${ready.haVersion} ready`);

    // 7. Automations HA loaded (item ids feed the trace retrieval).
    const listed = await listAutomations(d, baseUrl, token);
    if (!listed.ok) {
      fail(listed.reason);
      return;
    }
    /** @type {Record<string, string>} */
    const entityToItemId = {};
    for (const a of listed.automations) {
      if (a.itemId !== null) entityToItemId[a.entityId] = a.itemId;
      else warn(`automations: ${a.entityId} has no item id; its HA_Traces are not retrieved`);
    }
    const itemIds = [...new Set(Object.values(entityToItemId))].sort(byCodeUnit);

    // 8. Every automation on before the Capture and the first stimulus (Requirements 8.6 to 8.8).
    const enabled = await enableAutomations(ctx, driverDeps);
    record.automationsOn = enabled.record;
    if (!enabled.ok) {
      warn(`automations_not_on: ${enabled.detail}; entities: ${enabled.entities.join(", ") || "none"}`);
      fail(enabled.reason);
      return;
    }

    // 9. Capture subscribe, then the Stimulus_Schedule (Requirements 7, 8, 9).
    capture = openCapture(def, { token, url: wsUrl }, { WebSocket: d.WebSocket, now: d.now });
    ctx.capture = capture;
    const result = await runSchedule(def, ctx, driverDeps);
    record.driverCalls = result.calls;
    for (const w of result.warnings) warn(w);
    if (result.safetyStop !== null) {
      record.safetyStop = result.safetyStop;
      safetyRecorded = true;
    }
    if (result.windowEndMs !== null) record.windowEndMs = result.windowEndMs;
    capture.stop();
    record.flipsSeen = capture.flipsSeen();
    const capStatus = capture.status();
    rawCapture = capture.snapshot();
    record.t0HaIso = capture.t0HaIso();
    if (result.status === "failed") fail(result.reason ?? "driver:failed");
    if (capStatus.status === "failed") fail(`capture:${capStatus.reason ?? "failed"}`);
    if (record.status === "completed" && record.t0HaIso === null) fail("capture:no_t0");
    say(`window ended (${result.safetyStop?.reason ?? "no safety stop"}), ${record.flipsSeen} flips`);

    // 10. HA_Traces of every automation run (Requirement 10).
    if (itemIds.length > 0) {
      const opened = await openWsClient(wsUrl, token, {
        WebSocket: d.WebSocket,
        ...(d.wsTimeoutMs === undefined ? {} : { timeoutMs: d.wsTimeoutMs }),
      });
      if (!opened.ok) {
        warn(`traces: ${opened.reason}; no HA_Trace retrieved`);
      } else {
        traceClient = opened.client;
        const t0Ms = record.t0HaIso === null ? NaN : Date.parse(record.t0HaIso);
        const windowEndIso =
          Number.isFinite(t0Ms) && typeof record.windowEndMs === "number"
            ? new Date(t0Ms + record.windowEndMs).toISOString()
            : null;
        const triggeredCounts = countTriggered(rawCapture.entries, entityToItemId, {
          windowStartIso: record.t0HaIso,
          windowEndIso,
        });
        const fetched = await fetchTraces(traceClient, itemIds, { triggeredCounts, token });
        traces = fetched.traces;
        for (const w of fetched.warnings) warn(w);
        say(`${traces.length} HA_Traces retrieved`);
      }
    }
  };

  try {
    await body();
  } catch (e) {
    fail(`unexpected:${errorText(e).split(/\r?\n/)[0]?.slice(0, 300) ?? ""}`);
  } finally {
    // Teardown (Requirement 8.5): close sockets, Safety_Stop, then remove the container.
    try {
      capture?.stop();
    } catch {
      // Already closed.
    }
    try {
      traceClient?.close();
    } catch {
      // Already closed.
    }
    if (containerId !== null) {
      if (ctx !== null) {
        try {
          const stop = await safetyStop(ctx, "error", driverDeps);
          if (!safetyRecorded) {
            record.safetyStop = stop.record;
            safetyRecorded = true;
            for (const w of stop.warnings) warn(w);
          }
        } catch (e) {
          warn(`safety_stop: ${errorText(e)}`);
        }
      } else {
        warn("safety_stop: skipped, no HA_Token for this container");
      }
      try {
        await stopContainer(containerId, dockerDeps);
      } catch {
        warn("teardown: docker rm -f failed");
      }
      say("container removed");
    }
  }

  // Raw_Capture and HA_Traces (Requirements 9.3, 10.1, 12.8).
  if (rawCapture !== null) {
    const w = put(RUN_FILES.rawCapture, rawCapture);
    if (w.ok && w.gzipped && record.files !== undefined) record.files.rawCapture = `${RUN_FILES.rawCapture}.gz`;
  }
  for (const t of traces) put(t.file, t.trace);

  record.finishedAtIso = new Date(d.now()).toISOString();
  record.warnings = warnings.slice();
  if (record.status === "completed") record.statusReason = null;

  let haJson = put(RUN_FILES.haJson, record);
  if (!haJson.ok) {
    // The record itself held a secret (or could not be written): keep a minimal failed record.
    /** @type {import("../../src/runRecord.mjs").HaRunFile} */
    const minimal = {
      schema: HA_RUN_SCHEMA,
      scenarioId: id,
      run,
      scenarioSha256: def.scenarioSha256,
      status: "failed",
      statusReason: clean(haJson.reason.startsWith("secret_in:") ? haJson.reason : `write:${haJson.reason}`),
      finishedAtIso: record.finishedAtIso,
    };
    record.status = "failed";
    record.statusReason = minimal.statusReason;
    haJson = put(RUN_FILES.haJson, minimal);
  }

  const status = record.status;
  const reason = record.statusReason;
  say(`${status}${reason === null ? "" : ` (${reason})`} ${runDir}`);
  return {
    ok: status === "completed" && haJson.ok,
    scenarioId: id,
    run,
    runDir,
    status,
    reason,
    ...(haJson.ok ? { haJsonPath: haJson.path } : {}),
  };
}
