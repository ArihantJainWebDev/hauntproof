// Unit tests for the HA_Side env, Docker and onboarding libraries (task 10.7).
// Requirements: 2.2, 2.4, 2.5, 2.6, 3.8, 17.2, 17.3.
// Injected fakes only: no Docker, no network, never the real `validation/.env` (temp dirs only).
// The fake HA_Token is built at runtime so this file holds no Token_Like_String literal.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  HA_IMAGE,
  HA_STABLE_TAG,
  CHECK_CONFIG_PYTHON,
  checkApi,
  checkConfig,
  checkConfigArgs,
  containerLogs,
  prepareRuntimeDir,
  resolveDigest,
  runArgs,
  startContainer,
  stopContainer,
  waitForOnboarding,
  waitForReady,
  type ExecFileFn,
  type FetchFn,
} from "../scripts/lib/docker.mjs";
import { DEFAULT_ENV_PATH, parseEnv, readEnv, requireToken, writeEnvVar } from "../scripts/lib/env.mjs";
import { CLIENT_ID, CLIENT_NAME, onboard, type OnboardSocket } from "../scripts/lib/onboard.mjs";

/** A realistic-length (well over 100 characters) JWT-shaped HA_Token, assembled at runtime. */
function fakeToken(): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ iss: "fake-test-issuer-0123456789abcdef", iat: 1_700_000_000, exp: 2_015_360_000 }),
  ).toString("base64url");
  const signature = Buffer.from("fake-signature-for-tests-".repeat(2)).toString("base64url");
  return [header, payload, signature].join(".");
}
const TOKEN = fakeToken();
const DIGEST = `sha256:${"ab12".repeat(16)}`;
const OTHER_DIGEST = `sha256:${"cd34".repeat(16)}`;
const CONTAINER_ID = "0123456789ab".repeat(4);

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hp-lifecycle-"));
  tempDirs.push(dir);
  return dir;
}

/** Recording fake for the promisified `execFile`; `reply` decides each docker command's outcome. */
function fakeExec(reply: (args: readonly string[]) => { stdout: string } | Error) {
  const calls: { file: string; args: string[] }[] = [];
  const execFile: ExecFileFn = async (file, args) => {
    calls.push({ file, args: [...args] });
    const r = reply(args);
    if (r instanceof Error) throw r;
    return { stdout: r.stdout, stderr: "" };
  };
  return { execFile, calls };
}

/** Fake clock where `sleep` advances time instead of waiting. */
function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
  };
}

describe("env.mjs", () => {
  it("requireToken with no .env returns the variable name only", () => {
    const envPath = join(tempDir(), ".env");
    expect(existsSync(envPath)).toBe(false);
    expect(requireToken({ envPath })).toEqual({ ok: false, missing: "HP_HA_TOKEN" });
    expect(readEnv({ envPath })).toEqual({});
  });

  it("the default path is validation/.env and is not touched by these tests", () => {
    expect(DEFAULT_ENV_PATH.replace(/\\/g, "/").endsWith("validation/.env")).toBe(true);
  });

  it("placeholders count as absent; a written token is read back", () => {
    const envPath = join(tempDir(), ".env");
    writeFileSync(
      envPath,
      `# comment\nHP_HA_TOKEN=paste-long-lived-token-here\nHP_HA_DIGEST=sha256:${"0".repeat(64)}\nHP_HA_BASE_URL=http://127.0.0.1:8123\n`,
    );
    expect(readEnv({ envPath })).toEqual({ HP_HA_BASE_URL: "http://127.0.0.1:8123" });
    expect(requireToken({ envPath })).toEqual({ ok: false, missing: "HP_HA_TOKEN" });

    const w = writeEnvVar("HP_HA_TOKEN", TOKEN, { envPath });
    expect(w).toEqual({ ok: true });
    expect(JSON.stringify(w)).not.toContain(TOKEN);
    expect(requireToken({ envPath })).toEqual({ ok: true, token: TOKEN });
    // Other lines are kept; the token line is replaced, not duplicated.
    const text = readFileSync(envPath, "utf8");
    expect(text).toContain("# comment");
    expect(text).toContain("HP_HA_BASE_URL=http://127.0.0.1:8123");
    expect(text.match(/HP_HA_TOKEN=/g)).toHaveLength(1);
  });

  it("parseEnv rejects a malformed digest and keeps a real one", () => {
    expect(parseEnv("HP_HA_DIGEST=sha256:abc")).toEqual({});
    expect(parseEnv(`HP_HA_DIGEST="${DIGEST}"`)).toEqual({ HP_HA_DIGEST: DIGEST });
  });

  it("writeEnvVar failures name the variable, never the value", () => {
    const envPath = join(tempDir(), ".env");
    const bad = writeEnvVar("HP_HA_TOKEN", `${TOKEN}\n`, { envPath });
    expect(bad).toEqual({ ok: false, name: "HP_HA_TOKEN", reason: "invalid_value" });
    expect(JSON.stringify(bad)).not.toContain(TOKEN);
    expect(writeEnvVar("NOT_A_VAR", TOKEN, { envPath })).toEqual({
      ok: false,
      name: "NOT_A_VAR",
      reason: "unknown_variable",
    });
  });
});

describe("docker.mjs: digest", () => {
  it("a recorded digest is reused without touching Docker", async () => {
    const { execFile, calls } = fakeExec(() => new Error("docker must not be called"));
    const r = await resolveDigest({ HP_HA_DIGEST: DIGEST }, { execFile });
    expect(r).toEqual({ ok: true, digest: DIGEST, source: "env" });
    expect(calls).toEqual([]);
  });

  it("pulls stable, parses the RepoDigest and records it in .env", async () => {
    const envPath = join(tempDir(), ".env");
    const { execFile, calls } = fakeExec((args) =>
      args[0] === "inspect" ? { stdout: `${HA_IMAGE}@${OTHER_DIGEST}\n` } : { stdout: "pulled\n" },
    );
    const r = await resolveDigest({}, { execFile, envPath });
    expect(r).toEqual({ ok: true, digest: OTHER_DIGEST, source: "pulled" });
    expect(calls.map((c) => c.file)).toEqual(["docker", "docker"]);
    expect(calls[0]?.args).toEqual(["pull", HA_STABLE_TAG]);
    expect(calls[1]?.args).toEqual(["inspect", "--format", "{{index .RepoDigests 0}}", HA_STABLE_TAG]);
    expect(readEnv({ envPath }).HP_HA_DIGEST).toBe(OTHER_DIGEST);

    // The next Run of the set reuses the recorded digest (Requirement 2.4).
    const again = fakeExec(() => new Error("docker must not be called"));
    const r2 = await resolveDigest(readEnv({ envPath }), { execFile: again.execFile, envPath });
    expect(r2).toEqual({ ok: true, digest: OTHER_DIGEST, source: "env" });
    expect(again.calls).toEqual([]);
  });

  it("an inspect output without a sha256 RepoDigest fails and writes nothing", async () => {
    const envPath = join(tempDir(), ".env");
    for (const stdout of ["", "<no value>\n", `${HA_IMAGE}@sha256:short\n`, `${HA_IMAGE}:stable\n`]) {
      const { execFile } = fakeExec((args) => (args[0] === "inspect" ? { stdout } : { stdout: "" }));
      expect(await resolveDigest({}, { execFile, envPath })).toEqual({ ok: false, reason: "digest:no_repo_digest" });
    }
    expect(existsSync(envPath)).toBe(false);
  });

  it("a failed pull returns the failure without a token in the reason", async () => {
    const { execFile, calls } = fakeExec(() => Object.assign(new Error("pull failed"), { stderr: "denied\nmore" }));
    const r = await resolveDigest({}, { execFile, envPath: join(tempDir(), ".env") });
    expect(r).toEqual({ ok: false, reason: "digest:pull_failed: denied" });
    expect(calls).toHaveLength(1);
  });
});

describe("docker.mjs: container", () => {
  it("the docker run argument array binds 127.0.0.1:8123 and references @sha256:", () => {
    const args = runArgs("/abs/runtime", DIGEST);
    expect(args).toEqual([
      "run",
      "-d",
      "--rm",
      "-p",
      "127.0.0.1:8123:8123",
      "-v",
      "/abs/runtime:/config",
      `${HA_IMAGE}@${DIGEST}`,
    ]);
    const port = args[args.indexOf("-p") + 1];
    expect(port?.startsWith("127.0.0.1:8123:")).toBe(true);
    expect(args.at(-1)).toContain("@sha256:");
    expect(args.join(" ")).not.toContain(":stable");
  });

  it("prepareRuntimeDir writes config files into a fresh dir; startContainer runs docker on it", async () => {
    const runtimeDir = join(tempDir(), "s1", "run-1");
    const prepared = prepareRuntimeDir(runtimeDir, { "configuration.yaml": "homeassistant:\n", "automations.yaml": "[]\n" });
    expect(prepared).toEqual({ ok: true, runtimeDir });
    expect(readFileSync(join(runtimeDir, "configuration.yaml"), "utf8")).toBe("homeassistant:\n");
    const { execFile, calls } = fakeExec(() => ({ stdout: `${CONTAINER_ID}\n` }));
    const r = await startContainer(runtimeDir, DIGEST, { execFile });
    expect(r).toEqual({ ok: true, containerId: CONTAINER_ID, runtimeDir });
    expect(calls).toEqual([{ file: "docker", args: runArgs(runtimeDir, DIGEST) }]);
  });

  it("prepareRuntimeDir refuses an existing dir (never reused); startContainer refuses an unprepared dir and a bad digest", async () => {
    const existing = tempDir();
    expect(prepareRuntimeDir(existing, { "configuration.yaml": "x\n" })).toEqual({
      ok: false,
      reason: "start:runtime_dir_exists",
    });
    expect(prepareRuntimeDir(join(existing, "new"), { "automations.yaml": "[]\n" })).toEqual({
      ok: false,
      reason: "start:no_configuration_yaml",
    });
    expect(prepareRuntimeDir(join(existing, "evil"), { "configuration.yaml": "x\n", "../out.yaml": "x\n" })).toEqual({
      ok: false,
      reason: "start:invalid_config_path",
    });
    expect(existsSync(join(existing, "new"))).toBe(false);
    expect(existsSync(join(existing, "evil"))).toBe(false);
    const { execFile, calls } = fakeExec(() => ({ stdout: CONTAINER_ID }));
    expect(await startContainer(existing, DIGEST, { execFile })).toEqual({
      ok: false,
      reason: "start:runtime_dir_not_prepared",
    });
    expect(await startContainer(join(existing, "new"), `${HA_IMAGE}:stable`, { execFile })).toEqual({
      ok: false,
      reason: "start:invalid_digest",
    });
    expect(calls).toEqual([]);
  });

  it("stopContainer runs docker rm -f and is safe to call twice", async () => {
    let removed = false;
    const { execFile, calls } = fakeExec(() => {
      if (removed) return new Error("No such container");
      removed = true;
      return { stdout: CONTAINER_ID };
    });
    await stopContainer(CONTAINER_ID, { execFile });
    await stopContainer(CONTAINER_ID, { execFile });
    await stopContainer(null, { execFile });
    expect(calls).toEqual([
      { file: "docker", args: ["rm", "-f", CONTAINER_ID] },
      { file: "docker", args: ["rm", "-f", CONTAINER_ID] },
    ]);
  });
});

describe("docker.mjs: check_config and container logs", () => {
  function prepared(): string {
    const runtimeDir = join(tempDir(), "s1", "run-1", "config");
    const r = prepareRuntimeDir(runtimeDir, { "configuration.yaml": "http:\n" });
    if (!r.ok) throw new Error(r.reason);
    return r.runtimeDir;
  }

  it("runs HA's check_config in the same pinned image on the prepared directory", async () => {
    const dir = prepared();
    const { execFile, calls } = fakeExec(() => ({ stdout: "Testing configuration at /config\n" }));
    const r = await checkConfig(dir, DIGEST, { execFile });
    expect(r).toMatchObject({ ran: true, valid: true, exitCode: 0, errorLines: [], reason: null });
    expect(r.output).toContain("Testing configuration at /config");
    expect(calls).toEqual([{ file: "docker", args: checkConfigArgs(dir, DIGEST) }]);
    expect(checkConfigArgs(dir, DIGEST)).toEqual([
      "run",
      "--rm",
      "-v",
      `${dir}:/config`,
      "--entrypoint",
      CHECK_CONFIG_PYTHON,
      `${HA_IMAGE}@${DIGEST}`,
      "-m",
      "homeassistant",
      "--script",
      "check_config",
      "-c",
      "/config",
    ]);
    expect(checkConfigArgs(dir, DIGEST)).not.toContain("-d");
  });

  it("a non-zero exit or a Failed config / ERROR line is ha_config_invalid; a docker-level exit is not", async () => {
    const dir = prepared();
    const failing = fakeExec(() =>
      Object.assign(new Error("Command failed"), {
        code: 1,
        stdout: "Testing configuration at /config\nFailed config\n  automation: bad trigger\n",
        stderr: "",
      }),
    );
    const bad = await checkConfig(dir, DIGEST, { execFile: failing.execFile });
    expect(bad).toMatchObject({ ran: true, valid: false, exitCode: 1, reason: "ha_config_invalid: Failed config" });
    expect(bad.output).toContain("automation: bad trigger");

    const zeroWithError = fakeExec(() => ({ stdout: "Testing configuration at /config\nInvalid config for 'input_number'\n" }));
    expect(await checkConfig(dir, DIGEST, { execFile: zeroWithError.execFile })).toMatchObject({
      valid: false,
      reason: "ha_config_invalid: Invalid config for 'input_number'",
    });

    const logError: ExecFileFn = async () => ({ stdout: "", stderr: "2026-01-01 ERROR (MainThread) [homeassistant.config] boom\n" });
    expect(await checkConfig(dir, DIGEST, { execFile: logError })).toMatchObject({
      valid: false,
      exitCode: 0,
      reason: "ha_config_invalid: 2026-01-01 ERROR (MainThread) [homeassistant.config] boom",
    });

    const noBinary = fakeExec(() =>
      Object.assign(new Error("Command failed"), { code: 127, stdout: "", stderr: "exec: \"python\": executable file not found\n" }),
    );
    const r127 = await checkConfig(dir, DIGEST, { execFile: noBinary.execFile });
    expect(r127.valid).toBe(false);
    expect(r127.ran).toBe(false);
    expect(r127.reason).toMatch(/^check_config:docker_failed \(exit 127\)/);

    const unprepared = fakeExec(() => new Error("docker must not be called"));
    expect(await checkConfig(join(tempDir(), "missing"), DIGEST, { execFile: unprepared.execFile })).toMatchObject({
      ran: false,
      reason: "check_config:runtime_dir_not_prepared",
    });
    expect(unprepared.calls).toEqual([]);
  });

  it("containerLogs returns stdout and stderr of docker logs <id>", async () => {
    const { execFile, calls } = fakeExec(() => ({ stdout: "out line\n" }));
    const withErr: ExecFileFn = async (file, args, opts) => {
      await execFile(file, args, opts);
      return { stdout: "out line\n", stderr: "err line\n" };
    };
    const r = await containerLogs(CONTAINER_ID, { execFile: withErr });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.output).toContain("out line");
    expect(r.output).toContain("err line");
    expect(calls).toEqual([{ file: "docker", args: ["logs", CONTAINER_ID] }]);
    expect(await containerLogs(null, { execFile })).toEqual({ ok: false, reason: "logs:invalid_container_id" });
  });
});

describe("docker.mjs: waitForReady waits for RUNNING, the automation component and the expected automations", () => {
  interface ReadyScript {
    /** `/api/config` `state` per call (the last one repeats). */
    states?: string[];
    /** `/api/config` calls before `automation` is in `components`. */
    componentAfter?: number;
    /** `/api/states` calls before each id appears (Infinity: never). */
    entityAfter?: Record<string, number>;
  }
  function readyFetch(ids: string[], script: ReadyScript) {
    const log: string[] = [];
    let configCalls = 0;
    let statesCalls = 0;
    const fetch: FetchFn = async (url) => {
      const path = url.slice("http://127.0.0.1:8123".length);
      log.push(path);
      if (path === "/api/") return { status: 200, json: async () => ({ message: "API running." }) };
      if (path === "/api/config") {
        const n = configCalls++;
        const states = script.states ?? ["RUNNING"];
        const state = states[Math.min(n, states.length - 1)];
        const components = n >= (script.componentAfter ?? 0) ? ["api", "automation", "http"] : ["api", "http"];
        return { status: 200, json: async () => ({ version: "2026.11.3", state, components }) };
      }
      if (path === "/api/states") {
        const n = statesCalls++;
        const body = ids
          .filter((id) => n >= (script.entityAfter?.[id] ?? 0))
          .map((id) => ({ entity_id: `automation.${id}_entity`, state: "on", attributes: { id } }));
        return { status: 200, json: async () => body };
      }
      return { status: 404, json: async () => null };
    };
    return { fetch, log };
  }
  const IDS = ["a_first", "b_second", "reporter"];

  it("STARTING then RUNNING: returns only after /api/config reports RUNNING", async () => {
    const f = readyFetch(IDS, { states: ["NOT_RUNNING", "STARTING", "STARTING", "RUNNING"] });
    const r = await waitForReady(60_000, { fetch: f.fetch, ...fakeClock(), pollMs: 1000, token: TOKEN, expectedAutomationIds: IDS });
    expect(r).toEqual({ ok: true, haVersion: "2026.11.3" });
    // checkApi's /api/config read (NOT_RUNNING), then three polls until RUNNING, then one states read.
    expect(f.log.filter((p) => p === "/api/config")).toHaveLength(4);
    expect(f.log.at(-1)).toBe("/api/states");
  });

  it("a late automation component and a late automation entity are waited for", async () => {
    const f = readyFetch(IDS, { componentAfter: 4, entityAfter: { reporter: 3 } });
    const r = await waitForReady(60_000, { fetch: f.fetch, ...fakeClock(), pollMs: 1000, token: TOKEN, expectedAutomationIds: IDS });
    expect(r.ok).toBe(true);
    expect(f.log.filter((p) => p === "/api/config")).toHaveLength(5);
    expect(f.log.filter((p) => p === "/api/states")).toHaveLength(4);
  });

  it("an expected automation that never appears gives automations_not_loaded naming it", async () => {
    const clock = fakeClock();
    const start = clock.now();
    const f = readyFetch(IDS, { entityAfter: { b_second: Infinity } });
    const r = await waitForReady(20_000, { fetch: f.fetch, ...clock, pollMs: 1000, token: TOKEN, expectedAutomationIds: IDS });
    expect(r).toEqual({ ok: false, reason: "automations_not_loaded: missing b_second" });
    expect(clock.now() - start).toBeGreaterThanOrEqual(20_000);
  });

  it("a state that never becomes RUNNING gives ha_not_running; a component that never loads gives automations_not_loaded", async () => {
    const f = readyFetch(IDS, { states: ["STARTING"] });
    const r = await waitForReady(20_000, { fetch: f.fetch, ...fakeClock(), pollMs: 1000, token: TOKEN, expectedAutomationIds: IDS });
    expect(r).toEqual({ ok: false, reason: "ha_not_running (last state STARTING)" });
    expect(f.log).not.toContain("/api/states");
    expect(JSON.stringify(r)).not.toContain(TOKEN);

    const g = readyFetch(IDS, { componentAfter: Infinity });
    const r2 = await waitForReady(20_000, { fetch: g.fetch, ...fakeClock(), pollMs: 1000, token: TOKEN, expectedAutomationIds: IDS });
    expect(r2).toEqual({ ok: false, reason: "automations_not_loaded: component automation not in /api/config components" });
  });

  it("one time limit covers the whole wait (API, RUNNING and entities)", async () => {
    const clock = fakeClock();
    const start = clock.now();
    const f = readyFetch(IDS, { states: ["STARTING", "STARTING", "STARTING", "RUNNING"], entityAfter: { a_first: Infinity } });
    const r = await waitForReady(10_000, { fetch: f.fetch, ...clock, pollMs: 1000, token: TOKEN, expectedAutomationIds: IDS });
    expect(r).toEqual({ ok: false, reason: "automations_not_loaded: missing a_first" });
    const elapsed = clock.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(10_000);
    expect(elapsed).toBeLessThan(10_000 + 1000 + 1);
  });
});

describe("docker.mjs: readiness and the startup timeout", () => {
  it("waitForOnboarding returns the step list once HA answers", async () => {
    const clock = fakeClock();
    let n = 0;
    const fetch: FetchFn = async (url) => {
      expect(url).toBe("http://127.0.0.1:8123/api/onboarding");
      n += 1;
      if (n < 3) throw new Error("ECONNREFUSED");
      return { status: 200, json: async () => [{ step: "user", done: false }] };
    };
    const r = await waitForOnboarding(60_000, { fetch, ...clock, pollMs: 1000 });
    expect(r).toEqual({ ok: true, steps: [{ step: "user", done: false }] });
    expect(n).toBe(3);
  });

  it("the startup timeout path fails with a startup_timeout reason (no real waiting)", async () => {
    const clock = fakeClock();
    const start = clock.now();
    let n = 0;
    const fetch: FetchFn = async () => {
      n += 1;
      return { status: 502, json: async () => null };
    };
    const r = await waitForOnboarding(10_000, { fetch, ...clock, pollMs: 1000 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toMatch(/^startup_timeout:onboarding/);
    expect(r.reason).toContain("http 502");
    expect(clock.now() - start).toBeGreaterThanOrEqual(10_000);
    expect(n).toBeGreaterThanOrEqual(10);
  });

  it("checkApi sends the token only in the header and reads the HA_Version", async () => {
    const seen: { url: string; auth: unknown }[] = [];
    const fetch: FetchFn = async (url, init) => {
      seen.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization });
      if (url.endsWith("/api/")) return { status: 200, json: async () => ({ message: "API running." }) };
      return { status: 200, json: async () => ({ version: "2026.11.3" }) };
    };
    const r = await checkApi(TOKEN, 60_000, { fetch, ...fakeClock() });
    expect(r).toEqual({ ok: true, haVersion: "2026.11.3" });
    expect(seen.map((s) => s.url)).toEqual(["http://127.0.0.1:8123/api/", "http://127.0.0.1:8123/api/config"]);
    expect(seen.every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("checkApi timeout and 401 reasons never contain the token, even when the error quotes it", async () => {
    const clock = fakeClock();
    const quoting: FetchFn = async () => {
      throw new Error(`connect failed for Authorization: Bearer ${TOKEN}`);
    };
    const timedOut = await checkApi(TOKEN, 5000, { fetch: quoting, ...clock, pollMs: 1000 });
    expect(timedOut.ok).toBe(false);
    if (timedOut.ok) return;
    expect(timedOut.reason).toMatch(/^startup_timeout:api/);
    expect(timedOut.reason).not.toContain(TOKEN);

    const unauthorized: FetchFn = async () => ({ status: 401, json: async () => ({ message: "401" }) });
    const r401 = await checkApi(TOKEN, 5000, { fetch: unauthorized, ...fakeClock() });
    expect(r401).toEqual({ ok: false, reason: "api:unauthorized_401" });
    expect(await checkApi("", 5000, { fetch: unauthorized, ...fakeClock() })).toEqual({
      ok: false,
      reason: "api:token_required",
    });
  });
});

// ---------- onboarding ----------

type Json = Record<string, unknown>;

/** Fake HA WebSocket API: answers `auth` and `auth/long_lived_access_token` per `script`. */
function fakeWebSocket(script: { authOk?: boolean; result?: Json }) {
  const sent: Json[] = [];
  const urls: string[] = [];
  class FakeSocket implements OnboardSocket {
    private readonly listeners: Record<string, ((e?: any) => void)[]> = {};
    constructor(url: string) {
      urls.push(url);
      queueMicrotask(() => this.emit({ type: "auth_required", ha_version: "2026.11.3" }));
    }
    addEventListener(type: string, listener: (e?: any) => void): void {
      (this.listeners[type] ??= []).push(listener);
    }
    send(data: string): void {
      const msg = JSON.parse(data) as Json;
      sent.push(msg);
      queueMicrotask(() => {
        if (msg.type === "auth") {
          this.emit(script.authOk === false ? { type: "auth_invalid", message: "bad" } : { type: "auth_ok" });
        } else if (msg.type === "auth/long_lived_access_token") {
          this.emit({ id: msg.id, type: "result", ...(script.result ?? { success: true, result: TOKEN }) });
        }
      });
    }
    close(): void {}
    private emit(msg: Json): void {
      for (const l of this.listeners.message ?? []) l({ data: JSON.stringify(msg) });
    }
  }
  return { WebSocket: FakeSocket, sent, urls };
}

/** Fake onboarding HTTP endpoints; `users` and `token` are the JSON bodies returned. */
function fakeOnboardFetch(bodies: { users?: unknown; token?: unknown }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const body = url.endsWith("/api/onboarding/users") ? bodies.users : bodies.token;
    return { ok: true, status: 200, json: async () => body } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fetch: fetchFn, calls };
}

const PASSWORD = ["owner", "pass", "for", "tests"].join("-");
const AUTH_CODE = ["auth", "code", "42"].join("-");
const ACCESS = ["access", "token", "short", "lived"].join("-");

describe("onboard.mjs", () => {
  it("sends the documented request bodies and writes the HA_Token to .env", async () => {
    const envPath = join(tempDir(), ".env");
    const http = fakeOnboardFetch({ users: { auth_code: AUTH_CODE }, token: { access_token: ACCESS } });
    const ws = fakeWebSocket({});
    const r = await onboard(
      { baseUrl: "http://127.0.0.1:8123", envPath, wsTimeoutMs: 2000 },
      { fetch: http.fetch, WebSocket: ws.WebSocket, password: () => PASSWORD },
    );
    expect(r).toEqual({ ok: true, token: TOKEN });

    expect(http.calls.map((c) => [c.url, c.init.method])).toEqual([
      ["http://127.0.0.1:8123/api/onboarding/users", "POST"],
      ["http://127.0.0.1:8123/auth/token", "POST"],
    ]);
    expect(JSON.parse(String(http.calls[0]?.init.body))).toEqual({
      name: "Hauntproof Validation",
      username: "hauntproof",
      password: PASSWORD,
      language: "en",
      client_id: CLIENT_ID,
    });
    const form = new URLSearchParams(String(http.calls[1]?.init.body));
    expect((http.calls[1]?.init.headers as Record<string, string>)["content-type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(Object.fromEntries(form)).toEqual({
      grant_type: "authorization_code",
      code: AUTH_CODE,
      client_id: "http://127.0.0.1:8123/",
    });

    expect(ws.urls).toEqual(["ws://127.0.0.1:8123/api/websocket"]);
    expect(ws.sent).toEqual([
      { type: "auth", access_token: ACCESS },
      { id: 1, type: "auth/long_lived_access_token", client_name: CLIENT_NAME, lifespan: 365 },
    ]);
    expect(requireToken({ envPath })).toEqual({ ok: true, token: TOKEN });
  });

  it("a mismatched response shape returns the failing step and writes nothing", async () => {
    const good = { users: { auth_code: AUTH_CODE }, token: { access_token: ACCESS } };
    const cases: { name: string; users?: unknown; token?: unknown; ws?: Parameters<typeof fakeWebSocket>[0]; step: string }[] = [
      { name: "users without auth_code", users: { code: AUTH_CODE }, step: "users" },
      { name: "users not an object", users: [AUTH_CODE], step: "users" },
      { name: "token without access_token", token: { token: ACCESS }, step: "auth_token" },
      { name: "auth_invalid", ws: { authOk: false }, step: "websocket_auth" },
      { name: "result not a string", ws: { result: { success: true, result: { token: TOKEN } } }, step: "long_lived_token" },
      { name: "result unsuccessful", ws: { result: { success: false, error: { code: "x" } } }, step: "long_lived_token" },
    ];
    for (const c of cases) {
      const envPath = join(tempDir(), ".env");
      const http = fakeOnboardFetch({
        users: "users" in c ? c.users : good.users,
        token: "token" in c ? c.token : good.token,
      });
      const ws = fakeWebSocket(c.ws ?? {});
      const r = await onboard(
        { envPath, wsTimeoutMs: 2000 },
        { fetch: http.fetch, WebSocket: ws.WebSocket, password: () => PASSWORD },
      );
      expect(r, c.name).toEqual({ ok: false, step: c.step, reason: `onboarding:${c.step}` });
      expect(existsSync(envPath), c.name).toBe(false);
      const text = JSON.stringify(r);
      for (const secret of [TOKEN, PASSWORD, AUTH_CODE, ACCESS]) expect(text, c.name).not.toContain(secret);
    }
  });

  it("a failed .env write returns write_env without the token", async () => {
    const dir = tempDir();
    const envPath = join(dir, ".env");
    mkdirSync(envPath); // a directory where the file should be: the write fails
    const http = fakeOnboardFetch({ users: { auth_code: AUTH_CODE }, token: { access_token: ACCESS } });
    const r = await onboard(
      { envPath, wsTimeoutMs: 2000 },
      { fetch: http.fetch, WebSocket: fakeWebSocket({}).WebSocket, password: () => PASSWORD },
    );
    expect(r).toEqual({ ok: false, step: "write_env", reason: "onboarding:write_env" });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});
