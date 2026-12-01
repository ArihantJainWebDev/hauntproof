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
//   startContainer -> waitForOnboarding (unauthenticated) -> onboard -> waitForReady({ token })
// `waitForReady` is the design's name for the authenticated check (`checkApi`).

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

/**
 * Start a fresh HA container on a new runtime directory (Requirements 2.1, 3.6, 17.9).
 * Fails when `runtimeDir` already exists, so no Run reuses state from an earlier one.
 * `deps.configFiles` (relative path -> contents) are written into the new directory before
 * `docker run`, so HA boots with the Generated_HA_Config.
 * @param {string} runtimeDir under validation/ha-runtime/ (gitignored)
 * @param {string} digest `sha256:` + 64 hex
 * @param {Record<string, any>} [deps]
 * @returns {Promise<{ ok: true, containerId: string, runtimeDir: string } | { ok: false, reason: string }>}
 */
export async function startContainer(runtimeDir, digest, deps) {
  const d = resolveDeps(deps);
  if (typeof digest !== "string" || !DIGEST_RE.test(digest)) return { ok: false, reason: "start:invalid_digest" };
  if (typeof runtimeDir !== "string" || runtimeDir === "") return { ok: false, reason: "start:invalid_runtime_dir" };
  const abs = resolve(runtimeDir);
  if (existsSync(abs)) return { ok: false, reason: "start:runtime_dir_exists" };
  /** @type {Record<string, string>} */
  const files = deps?.configFiles ?? {};
  try {
    mkdirSync(abs, { recursive: true });
    for (const [name, contents] of Object.entries(files)) {
      const target = normalize(join(abs, name));
      if (isAbsolute(name) || !target.startsWith(abs + sep)) return { ok: false, reason: "start:invalid_config_path" };
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents, "utf8");
    }
  } catch (err) {
    return { ok: false, reason: `start:runtime_dir_failed: ${errText(err)}` };
  }
  const run = await docker(d, runArgs(abs, digest));
  if (!run.ok) return { ok: false, reason: `start:docker_run_failed: ${run.error}` };
  const containerId = run.stdout.trim();
  if (!CONTAINER_ID_RE.test(containerId)) return { ok: false, reason: "start:no_container_id" };
  return { ok: true, containerId, runtimeDir: abs };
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

/**
 * The design's wait-for-ready, run after onboarding: `checkApi(deps.token, timeoutMs, deps)`.
 * @param {number} timeoutMs
 * @param {Record<string, any> & { token: string }} deps
 * @returns {Promise<{ ok: true, haVersion: string } | { ok: false, reason: string }>}
 */
export async function waitForReady(timeoutMs, deps) {
  return checkApi(deps?.token, timeoutMs, deps);
}
