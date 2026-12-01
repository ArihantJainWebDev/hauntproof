// scripts/lib/docker.mjs
// HA_Side: the HA container lifecycle (Requirements 2.1 to 2.6, 3.6, 8.5, 12.7, 17.9).
//
// - Docker is called only through `execFile` with argument arrays, never a shell string.
// - Every function takes injectable deps so tests run with fakes and no Docker or network:
//     execFile(file, args, opts) => Promise<{ stdout, stderr }>   (default: promisified node:child_process execFile)
//     fetch                                                        (default: globalThis.fetch)
//     now() => epoch ms                                            (default: Date.now)
//     sleep(ms) => Promise<void>                                   (default: setTimeout)
//     writeEnvVar / envPath                                        (default: ./env.mjs, validation/.env)
// - Expected failures are values `{ ok: false, reason }`. Reasons never hold the HA_Token:
//   every message that may quote external text goes through `redact`.
//
// Readiness is split in two because the API checks need the HA_Token, which only exists
// after onboarding (lib/onboard.mjs). The Run flow is:
//   prepareRuntimeDir -> checkConfig -> startContainer -> waitForOnboarding (unauthenticated)
//   -> onboard -> waitForReady({ token, expectedAutomationIds }) -> ... -> containerLogs -> stopContainer
// `waitForReady` is the authenticated check: `GET /api/` answers, then `GET /api/config`
// reports `state: "RUNNING"` with `automation` in `components`, then `GET /api/states` lists
// every expected automation (matched by `attributes.id`). HA answers `/api/` while it is still
// starting, so the API alone is not enough: before the automation integration is set up,
// `automation.turn_on` is an unknown service (HTTP 400). One time limit covers the whole wait.

import { execFile as nodeExecFile } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { redact } from "../../src/secrets.mjs";
import { writeEnvVar as defaultWriteEnvVar } from "./env.mjs";

export const HA_IMAGE = "ghcr.io/home-assistant/home-assistant";
export const HA_STABLE_TAG = `${HA_IMAGE}:stable`;
export const DEFAULT_BASE_URL = "http://127.0.0.1:8123";
/** Loopback-only port publication (Requirement 2.5). */
export const PORT_BINDING = "127.0.0.1:8123:8123";
export const DEFAULT_POLL_MS = 1000;

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const REPO_DIGEST_RE = /@(sha256:[0-9a-f]{64})\s*$/;
const CONTAINER_ID_RE = /^[0-9a-f]{12,64}$/;
/** Docker can take minutes to pull; this bounds a single docker command. */
const DOCKER_TIMEOUT_MS = 15 * 60 * 1000;
/** Upper bound on one HTTP request while polling. */
const REQUEST_TIMEOUT_MS = 5000;

const defaultExecFile = promisify(nodeExecFile);

/** @param {Record<string, any>} [deps] */
function resolveDeps(deps = {}) {
  return {
    execFile: deps.execFile ?? defaultExecFile,
    fetch: deps.fetch ?? globalThis.fetch,
    now: deps.now ?? (() => Date.now()),
    sleep: deps.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))),
    writeEnvVar: deps.writeEnvVar ?? defaultWriteEnvVar,
    envPath: deps.envPath,
    baseUrl: String(deps.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
    pollMs: typeof deps.pollMs === "number" && deps.pollMs >= 0 ? deps.pollMs : DEFAULT_POLL_MS,
  };
}

/**
 * First line of an error's stderr or message, redacted. Never the full output.
 * @param {unknown} err
 * @param {string} [token]
 */
function errText(err, token) {
  const e = /** @type {any} */ (err);
  const raw = String((e && (e.stderr || e.message)) || e || "unknown error");
  const line = raw.trim().split(/\r?\n/)[0] ?? "";
  return redact(line.slice(0, 300), token);
}

/**
 * Run one docker command with an argument array.
 * @param {ReturnType<typeof resolveDeps>} d
 * @param {string[]} args
 * @returns {Promise<{ ok: true, stdout: string } | { ok: false, error: string }>}
 */
async function docker(d, args) {
  try {
    const r = await d.execFile("docker", args, { windowsHide: true, timeout: DOCKER_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
    return { ok: true, stdout: String(r?.stdout ?? "") };
  } catch (err) {
    return { ok: false, error: errText(err) };
  }
}

/**
 * The Image_Digest for this set of Runs (Requirements 2.1, 2.2, 2.4).
 * A real `HP_HA_DIGEST` in `env` is reused without touching Docker. Otherwise the `stable`
 * tag is pulled, its RepoDigest read, and the `sha256:` digest written to `validation/.env`.
 * @param {{ HP_HA_DIGEST?: string }} env as returned by readEnv()
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ok: true, digest: string, source: "env" | "pulled" } | { ok: false, reason: string }>}
 */
export async function resolveDigest(env, deps) {
  const d = resolveDeps(deps);
  const existing = env?.HP_HA_DIGEST;
  if (typeof existing === "string" && DIGEST_RE.test(existing)) {
    return { ok: true, digest: existing, source: "env" };
  }
  const pull = await docker(d, ["pull", HA_STABLE_TAG]);
  if (!pull.ok) return { ok: false, reason: `digest:pull_failed: ${pull.error}` };
  const inspect = await docker(d, ["inspect", "--format", "{{index .RepoDigests 0}}", HA_STABLE_TAG]);
  if (!inspect.ok) return { ok: false, reason: `digest:inspect_failed: ${inspect.error}` };
  const m = REPO_DIGEST_RE.exec(inspect.stdout.trim());
  if (m === null) return { ok: false, reason: "digest:no_repo_digest" };
  const digest = /** @type {string} */ (m[1]);
  const written = d.writeEnvVar("HP_HA_DIGEST", digest, d.envPath === undefined ? {} : { envPath: d.envPath });
  if (!written.ok) return { ok: false, reason: `digest:env_${written.reason}` };
  return { ok: true, digest, source: "pulled" };
}

/**
 * The `docker run` argument array (exported for tests, Requirement 2.5).
 * @param {string} absRuntimeDir
 * @param {string} digest
 */
export function runArgs(absRuntimeDir, digest) {
  return ["run", "-d", "--rm", "-p", PORT_BINDING, "-v", `${absRuntimeDir}:/config`, `${HA_IMAGE}@${digest}`];
}

/** The file every prepared runtime directory holds; `startContainer` refuses a directory without it. */
const CONFIGURATION_FILE = "configuration.yaml";

/**
 * Create a fresh runtime directory and write the Generated_HA_Config into it
 * (Requirements 3.6, 17.9). Fails when `runtimeDir` already exists, so no Run reuses state
 * from an earlier one; this is the only place a runtime directory is created.
 * @param {string} runtimeDir under validation/ha-runtime/ (gitignored)
 * @param {Record<string, string>} configFiles relative path -> contents; must hold `configuration.yaml`
 * @returns {{ ok: true, runtimeDir: string } | { ok: false, reason: string }}
 */
export function prepareRuntimeDir(runtimeDir, configFiles) {
  if (typeof runtimeDir !== "string" || runtimeDir === "") return { ok: false, reason: "start:invalid_runtime_dir" };
  if (configFiles === null || typeof configFiles !== "object" || typeof configFiles[CONFIGURATION_FILE] !== "string") {
    return { ok: false, reason: "start:no_configuration_yaml" };
  }
  const abs = resolve(runtimeDir);
  if (existsSync(abs)) return { ok: false, reason: "start:runtime_dir_exists" };
  for (const name of Object.keys(configFiles)) {
    const target = normalize(join(abs, name));
    if (isAbsolute(name) || !target.startsWith(abs + sep)) return { ok: false, reason: "start:invalid_config_path" };
  }
  try {
    mkdirSync(abs, { recursive: true });
    for (const [name, contents] of Object.entries(configFiles)) {
      const target = normalize(join(abs, name));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents, "utf8");
    }
  } catch (err) {
    return { ok: false, reason: `start:runtime_dir_failed: ${errText(err)}` };
  }
  return { ok: true, runtimeDir: abs };
}

/**
 * Start an HA container on a runtime directory prepared by `prepareRuntimeDir` for this Run
 * (Requirements 2.1, 3.6). Refuses a missing directory or one without `configuration.yaml`.
 * @param {string} runtimeDir
 * @param {string} digest `sha256:` + 64 hex
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ok: true, containerId: string, runtimeDir: string } | { ok: false, reason: string }>}
 */
export async function startContainer(runtimeDir, digest, deps) {
  const d = resolveDeps(deps);
  if (typeof digest !== "string" || !DIGEST_RE.test(digest)) return { ok: false, reason: "start:invalid_digest" };
  if (typeof runtimeDir !== "string" || runtimeDir === "") return { ok: false, reason: "start:invalid_runtime_dir" };
  const abs = resolve(runtimeDir);
  if (!existsSync(join(abs, CONFIGURATION_FILE))) return { ok: false, reason: "start:runtime_dir_not_prepared" };
  const run = await docker(d, runArgs(abs, digest));
  if (!run.ok) return { ok: false, reason: `start:docker_run_failed: ${run.error}` };
  const containerId = run.stdout.trim();
  if (!CONTAINER_ID_RE.test(containerId)) return { ok: false, reason: "start:no_container_id" };
  return { ok: true, containerId, runtimeDir: abs };
}

/** Python binary inside the HA image used for `check_config` (verified on the pinned image). */
export const CHECK_CONFIG_PYTHON = "python";

/**
 * The `check_config` argument array (exported for tests, Requirement 3.6): a one-off
 * container of the same pinned image on the prepared config directory.
 * @param {string} absRuntimeDir
 * @param {string} digest
 */
export function checkConfigArgs(absRuntimeDir, digest) {
  return [
    "run",
    "--rm",
    "-v",
    `${absRuntimeDir}:/config`,
    "--entrypoint",
    CHECK_CONFIG_PYTHON,
    `${HA_IMAGE}@${digest}`,
    "-m",
    "homeassistant",
    "--script",
    "check_config",
    "-c",
    "/config",
  ];
}

/** Docker's own exit codes (daemon error, command not executable, command not found). */
const DOCKER_OWN_EXIT_CODES = new Set([125, 126, 127]);
/** Lines that make `check_config` output an error even with exit code 0. */
const CHECK_CONFIG_ERROR_LINE_RE = /^\s*(?:Failed config|Invalid config)\b|\b(?:ERROR|CRITICAL)\b/;

/**
 * Validate the prepared config with HA's own `check_config` script before HA starts.
 * Rule: the config is invalid when the script exits non-zero (it exits with the number of
 * failed integrations), or when any output line starts with `Failed config` / `Invalid config`
 * or carries an `ERROR` / `CRITICAL` log level. Docker's own exit codes (125, 126, 127) are a
 * harness failure (`check_config:docker_failed`), not an invalid config. Never throws.
 * `output` is the raw stdout and stderr; the caller redacts it before saving.
 * @param {string} runtimeDir prepared by `prepareRuntimeDir`
 * @param {string} digest
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ran: boolean, valid: boolean, exitCode: number | null, output: string, errorLines: string[], reason: string | null }>}
 */
export async function checkConfig(runtimeDir, digest, deps) {
  const d = resolveDeps(deps);
  if (typeof digest !== "string" || !DIGEST_RE.test(digest)) {
    return { ran: false, valid: false, exitCode: null, output: "", errorLines: [], reason: "check_config:invalid_digest" };
  }
  const abs = resolve(String(runtimeDir ?? ""));
  if (!existsSync(join(abs, CONFIGURATION_FILE))) {
    return { ran: false, valid: false, exitCode: null, output: "", errorLines: [], reason: "check_config:runtime_dir_not_prepared" };
  }
  /** @type {number | null} */
  let exitCode = 0;
  let stdout = "";
  let stderr = "";
  try {
    const r = await d.execFile("docker", checkConfigArgs(abs, digest), {
      windowsHide: true,
      timeout: DOCKER_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    stdout = String(r?.stdout ?? "");
    stderr = String(r?.stderr ?? "");
  } catch (err) {
    const e = /** @type {any} */ (err);
    stdout = String(e?.stdout ?? "");
    stderr = String(e?.stderr ?? e?.message ?? "");
    exitCode = typeof e?.code === "number" ? e.code : null;
  }
  const output = `--- stdout ---\n${stdout}${stdout.endsWith("\n") || stdout === "" ? "" : "\n"}--- stderr ---\n${stderr}${stderr.endsWith("\n") || stderr === "" ? "" : "\n"}`;
  const errorLines = `${stdout}\n${stderr}`
    .split(/\r?\n/)
    .filter((l) => CHECK_CONFIG_ERROR_LINE_RE.test(l))
    .map((l) => l.trim());
  if (exitCode !== null && DOCKER_OWN_EXIT_CODES.has(exitCode)) {
    const first = stderr.trim().split(/\r?\n/)[0] ?? "";
    return { ran: false, valid: false, exitCode, output, errorLines, reason: `check_config:docker_failed (exit ${exitCode}): ${first.slice(0, 300)}` };
  }
  if (exitCode === null) {
    return { ran: false, valid: false, exitCode, output, errorLines, reason: `check_config:docker_failed: ${errText({ stderr })}` };
  }
  const valid = exitCode === 0 && errorLines.length === 0;
  if (valid) return { ran: true, valid, exitCode, output, errorLines, reason: null };
  const firstLine = errorLines[0] ?? `exit ${exitCode}`;
  return { ran: true, valid, exitCode, output, errorLines, reason: `ha_config_invalid: ${firstLine.slice(0, 300)}` };
}

/**
 * `docker logs <id>` (stdout and stderr) before the container is removed; the container runs
 * with `--rm`, so its log is gone after `docker rm -f`. Never throws. The caller redacts.
 * @param {string | null | undefined} containerId
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ok: true, output: string } | { ok: false, reason: string }>}
 */
export async function containerLogs(containerId, deps) {
  if (typeof containerId !== "string" || !CONTAINER_ID_RE.test(containerId)) return { ok: false, reason: "logs:invalid_container_id" };
  const d = resolveDeps(deps);
  try {
    const r = await d.execFile("docker", ["logs", containerId], {
      windowsHide: true,
      timeout: DOCKER_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
    const stdout = String(r?.stdout ?? "");
    const stderr = String(r?.stderr ?? "");
    return { ok: true, output: `--- stdout ---\n${stdout}${stdout.endsWith("\n") || stdout === "" ? "" : "\n"}--- stderr ---\n${stderr}` };
  } catch (err) {
    return { ok: false, reason: `logs:docker_logs_failed: ${errText(err)}` };
  }
}

/**
 * `docker rm -f <id>` (Requirement 8.5 teardown). Never throws; safe to call twice
 * (a second call finds no container and its error is ignored).
 * @param {string | null | undefined} containerId
 * @param {Record<string, any>} [deps]
 * @returns {Promise<void>}
 */
export async function stopContainer(containerId, deps) {
  if (typeof containerId !== "string" || !CONTAINER_ID_RE.test(containerId)) return;
  const d = resolveDeps(deps);
  await docker(d, ["rm", "-f", containerId]);
}

/**
 * One GET; never throws.
 * @param {ReturnType<typeof resolveDeps>} d
 * @param {string} path
 * @param {number} remainingMs
 * @param {string} [token]
 * @returns {Promise<{ ok: true, status: number, body: unknown } | { ok: false, error: string }>}
 */
async function getJson(d, path, remainingMs, token) {
  try {
    /** @type {Record<string, string>} */
    const headers = { Accept: "application/json" };
    if (token !== undefined) headers.Authorization = `Bearer ${token}`;
    const res = await d.fetch(`${d.baseUrl}${path}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, remainingMs))),
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { ok: true, status: res.status, body };
  } catch (err) {
    return { ok: false, error: errText(err, token) };
  }
}

/** @param {unknown} body */
function isStepList(body) {
  return (
    Array.isArray(body) &&
    body.length > 0 &&
    body.every((s) => s !== null && typeof s === "object" && typeof s.step === "string" && typeof s.done === "boolean")
  );
}

/**
 * Poll `GET /api/onboarding` (unauthenticated) until it returns a JSON step list
 * (`[{ step, done }]`), or the startup timeout passes (Requirement 2.6).
 * @param {number} timeoutMs
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ok: true, steps: { step: string, done: boolean }[] } | { ok: false, reason: string }>}
 */
export async function waitForOnboarding(timeoutMs, deps) {
  const d = resolveDeps(deps);
  const deadline = d.now() + timeoutMs;
  let last = "no response";
  for (;;) {
    const remaining = deadline - d.now();
    if (remaining <= 0) return { ok: false, reason: `startup_timeout:onboarding (${last})` };
    const r = await getJson(d, "/api/onboarding", remaining);
    if (r.ok && r.status === 200 && isStepList(r.body)) {
      return { ok: true, steps: /** @type {{ step: string, done: boolean }[]} */ (r.body) };
    }
    last = r.ok ? `http ${r.status}` : r.error;
    if (deadline - d.now() <= 0) return { ok: false, reason: `startup_timeout:onboarding (${last})` };
    await d.sleep(d.pollMs);
  }
}

/**
 * After onboarding: poll `GET /api/` with the HA_Token until `{"message":"API running."}`,
 * then read the HA_Version from `GET /api/config` `version` (Requirements 2.3, 2.6).
 * A 401/403 stops at once (the token is wrong; waiting will not help).
 * @param {string} token the HA_Token; used only in the Authorization header, never in a reason
 * @param {number} timeoutMs
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ok: true, haVersion: string } | { ok: false, reason: string }>}
 */
export async function checkApi(token, timeoutMs, deps) {
  if (typeof token !== "string" || token === "") return { ok: false, reason: "api:token_required" };
  const d = resolveDeps(deps);
  const deadline = d.now() + timeoutMs;
  let last = "no response";
  for (;;) {
    const remaining = deadline - d.now();
    if (remaining <= 0) return { ok: false, reason: `startup_timeout:api (${last})` };
    const api = await getJson(d, "/api/", remaining, token);
    if (api.ok && (api.status === 401 || api.status === 403)) return { ok: false, reason: `api:unauthorized_${api.status}` };
    if (api.ok && api.status === 200 && /** @type {any} */ (api.body)?.message === "API running.") {
      const cfg = await getJson(d, "/api/config", Math.max(1, deadline - d.now()), token);
      const version = cfg.ok && cfg.status === 200 ? /** @type {any} */ (cfg.body)?.version : undefined;
      if (typeof version === "string" && version !== "") return { ok: true, haVersion: version };
      last = cfg.ok ? `config http ${cfg.status} without version` : cfg.error;
    } else {
      last = api.ok ? `http ${api.status}` : api.error;
    }
    if (deadline - d.now() <= 0) return { ok: false, reason: `startup_timeout:api (${last})` };
    await d.sleep(d.pollMs);
  }
}

/** HA's core state once startup has finished (`GET /api/config` `state`). */
const HA_RUNNING_STATE = "RUNNING";
/** The integration that provides `automation.*` entities and the `automation.turn_on` service. */
const AUTOMATION_COMPONENT = "automation";

/**
 * The `attributes.id` of every `automation.*` entity in a `GET /api/states` body.
 * @param {unknown} body
 * @returns {Set<string>}
 */
function loadedAutomationIds(body) {
  /** @type {Set<string>} */
  const ids = new Set();
  if (!Array.isArray(body)) return ids;
  for (const s of body) {
    if (s === null || typeof s !== "object") continue;
    if (typeof s.entity_id !== "string" || !s.entity_id.startsWith("automation.")) continue;
    const id = s.attributes !== null && typeof s.attributes === "object" ? s.attributes.id : undefined;
    if (typeof id === "string" && id !== "") ids.add(id);
  }
  return ids;
}

/**
 * The wait-for-ready, run after onboarding, under one time limit `timeoutMs` for all phases:
 * 1. `checkApi`: `GET /api/` answers and `GET /api/config` gives the HA_Version;
 * 2. `GET /api/config` until `state === "RUNNING"` and `components` includes `automation`;
 * 3. `GET /api/states` until every id in `deps.expectedAutomationIds` is the `attributes.id`
 *    of an `automation.*` entity.
 * Timeout reasons: `ha_not_running (...)` when HA never reported RUNNING, and
 * `automations_not_loaded: ...` when the automation component or an expected automation
 * (named) never appeared. A 401/403 or an API timeout keeps the `checkApi` reason.
 * @param {number} timeoutMs
 * @param {Record<string, any> & { token: string, expectedAutomationIds?: readonly string[] }} deps
 * @returns {Promise<{ ok: true, haVersion: string } | { ok: false, reason: string }>}
 */
export async function waitForReady(timeoutMs, deps) {
  const d = resolveDeps(deps);
  const token = deps?.token;
  const deadline = d.now() + timeoutMs;
  const api = await checkApi(token, timeoutMs, deps);
  if (!api.ok) return api;
  const expected = [...new Set(deps?.expectedAutomationIds ?? [])].sort();

  // Phase 2: core state RUNNING and the automation integration loaded.
  let lastState = "unknown";
  let componentSeen = false;
  for (;;) {
    const remaining = deadline - d.now();
    if (remaining <= 0) {
      return lastState === HA_RUNNING_STATE
        ? { ok: false, reason: `automations_not_loaded: component ${AUTOMATION_COMPONENT} not in /api/config components` }
        : { ok: false, reason: `ha_not_running (last state ${lastState})` };
    }
    const cfg = await getJson(d, "/api/config", remaining, token);
    if (cfg.ok && cfg.status === 200) {
      const body = /** @type {any} */ (cfg.body);
      lastState = typeof body?.state === "string" && body.state !== "" ? body.state : "missing";
      componentSeen = Array.isArray(body?.components) && body.components.includes(AUTOMATION_COMPONENT);
      if (lastState === HA_RUNNING_STATE && componentSeen) break;
    } else {
      lastState = cfg.ok ? `http ${cfg.status}` : redact(cfg.error, token);
    }
    if (deadline - d.now() <= 0) continue;
    await d.sleep(d.pollMs);
  }

  // Phase 3: every expected automation entity exists.
  if (expected.length === 0) return api;
  let missing = expected;
  let last = "";
  for (;;) {
    const remaining = deadline - d.now();
    if (remaining <= 0) {
      return { ok: false, reason: `automations_not_loaded: missing ${missing.join(", ")}${last === "" ? "" : ` (${last})`}` };
    }
    const states = await getJson(d, "/api/states", remaining, token);
    if (states.ok && states.status === 200) {
      const loaded = loadedAutomationIds(states.body);
      missing = expected.filter((id) => !loaded.has(id));
      last = "";
      if (missing.length === 0) return api;
    } else {
      last = states.ok ? `http ${states.status}` : redact(states.error, token);
    }
    if (deadline - d.now() <= 0) continue;
    await d.sleep(d.pollMs);
  }
}
