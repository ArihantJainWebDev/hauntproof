// Unit tests for the HA Run orchestration (task 11.3).
// Requirements: 2.6, 6.10, 8.5, 9.5, 12.2, 12.3, 12.9, 14.1.
//
// `runScenarioOnHa` runs end to end against injected fakes only: a fake `execFile` (docker and
// `git rev-parse HEAD`), a fake HA that answers REST and auto-answers the WebSocket protocol
// (onboarding token, Capture subscription, trace/list and trace/get), and a fake clock whose
// `sleep` advances virtual time. Results, runtime and `.env` live in a temp directory; the real
// `validation/results`, `validation/ha-runtime` and `validation/.env` are never touched.
// Expected values are read from each Scenario_Definition, never typed here. The planted HA_Token
// is built at runtime so this file holds no Token_Like_String literal.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import type { CaptureSocket } from "../scripts/lib/capture.mjs";
import type { ExecFileFn, FetchResponseLike } from "../scripts/lib/docker.mjs";
import { RUN_FILES, makePrivacyScrubber, runScenarioOnHa } from "../scripts/lib/orchestrate.mjs";
import type { OrchestrateDeps, RunScenarioResult } from "../scripts/lib/orchestrate.mjs";
import { readRunFile } from "../src/runRecord.mjs";
import { SCENARIOS_DIR, listP0, loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";
import { checkHaRunFile, loadRuns } from "../src/verdict";

const BASE_URL = "http://127.0.0.1:8123";
const START_MS = Date.UTC(2026, 0, 1, 12, 0, 0);
const HA_VERSION = "2026.1.0";

/** A JWT-shaped string like a real HA long-lived token, built at runtime. */
function plantedJwt(iss: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iss, iat: 1 })).toString("base64url");
  const signature = ["b3Jj", "aGVz", "dHJh", "dGU", "x"].join("");
  return [header, payload, signature].join(".");
}
const TOKEN = plantedJwt("orchestrate-test");
/** The short-lived onboarding access token; also must never reach a file or a log line. */
const ACCESS_TOKEN = plantedJwt("orchestrate-test-access");
const DIGEST = `sha256:${"ab".repeat(32)}`;
const GIT_COMMIT = "a1b2c3d4e5".repeat(4);
const CONTAINER_ID = "abcdef012345".repeat(2);

/** Fake host identity injected into every Run; planted in the fake docker output below. */
const FAKE_HOST = { homedir: "C:\\Users\\GhostUser", username: "GhostUser", hostname: "PUMPKIN-PC" };
/** Fake onboarding owner password injected into every Run (the real one is random per Run). */
const FAKE_PASSWORD = "fake-owner-pw-Zq81xY";

function loadOk(id: string, dir?: string): ScenarioDefinition {
  const r = loadScenario(id, dir);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

function p0Ids(): string[] {
  const r = listP0();
  if (!r.ok) throw new Error(`listP0 failed: ${r.error}`);
  return r.ids;
}

/** Every file under `dir` (recursive), as text; `.gz` files are unpacked. */
function filesUnder(dir: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else {
      const bytes = readFileSync(p);
      out.push({ path: p, text: (p.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8") });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Fake clock

class FakeClock {
  t = START_MS;
  now = (): number => this.t;
  sleep = async (ms: number): Promise<void> => {
    this.t += ms;
  };
  iso(): string {
    return new Date(this.t).toISOString();
  }
}

// ---------------------------------------------------------------------------------------------
// Fake HA: REST (fetch) and an auto-answering WebSocket

type Listener = (e: { data: unknown }) => void;

interface FakeHaOptions {
  /** HTTP status of `GET /api/onboarding`; anything but 200 keeps HA "starting". */
  onboardingStatus?: number;
  /** The n-th `GET /api/states` (1-based) returns a response whose `status` throws. */
  throwOnStatesListCall?: number;
  /** The server closes the Capture socket right after the first stimulus. */
  closeCaptureAfterFirstStimulus?: boolean;
  /** `GET /api/config` `state` per call (the last one repeats); default always RUNNING. */
  configStates?: string[];
  /** `GET /api/config` calls before `automation` is in `components` (Infinity: never). */
  automationComponentAfter?: number;
  /** One automation entity absent from `GET /api/states` until that call index (0-based; Infinity: never). */
  hiddenAutomation?: { id: string; visibleFromCall: number };
  /** `check_config` exits 1 with a `Failed config` report. */
  checkConfigFails?: boolean;
}

class FakeSocket implements CaptureSocket {
  readonly sent: Record<string, unknown>[] = [];
  closedByClient = false;
  subscribed = false;
  private readonly listeners: Record<string, Listener[]> = { message: [], close: [], error: [] };
  constructor(
    readonly url: string,
    private readonly ha: FakeHa,
  ) {
    ha.sockets.push(this);
    queueMicrotask(() => this.emit({ type: "auth_required", ha_version: HA_VERSION }));
  }
  addEventListener(type: string, listener: Listener): void {
    (this.listeners[type] ??= []).push(listener);
  }
  send(data: string): void {
    const msg = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(msg);
    queueMicrotask(() => this.ha.onWsMessage(this, msg));
  }
  close(): void {
    this.closedByClient = true;
  }
  emit(msg: unknown): void {
    for (const l of this.listeners.message ?? []) l({ data: JSON.stringify(msg) });
  }
  serverClose(): void {
    for (const l of this.listeners.close ?? []) l({ data: undefined });
  }
}

interface RestCall {
  method: string;
  path: string;
  body: unknown;
}

class FakeHa {
  readonly rest: RestCall[] = [];
  readonly sockets: FakeSocket[] = [];
  /** Shared ordered log of REST calls and docker commands, for teardown ordering. */
  readonly timeline: string[] = [];
  readonly automations = new Map<string, string>();
  readonly helpers = new Map<string, string>();
  private stimulusCount = 0;
  private statesLists = 0;
  private configCalls = 0;
  /** What the last `GET /api/config` reported. */
  lastConfig: { state: string; automationComponent: boolean } | null = null;
  /** `lastConfig` at the moment of each `automation.turn_on` call. */
  readonly configAtTurnOn: ({ state: string; automationComponent: boolean } | null)[] = [];

  constructor(
    private readonly clock: FakeClock,
    def: ScenarioDefinition,
    readonly opts: FakeHaOptions = {},
  ) {
    const ids = [...def.automationsYaml.matchAll(/^\s*-?\s*id:\s*"?([A-Za-z0-9_]+)"?/gm)].map((m) => m[1] as string);
    if (def.json.usesLux) ids.push("sensor_reporter");
    for (const id of ids) this.automations.set(`automation.${id}`, "off");
    for (const h of def.json.helpers) this.helpers.set(h.entityId, String(h.initial));
  }

  /** The class `runScenarioOnHa` constructs for every socket. */
  readonly WebSocket = ((ha: FakeHa) =>
    class extends FakeSocket {
      constructor(url: string) {
        super(url, ha);
      }
    })(this);

  stimulusCalls(): RestCall[] {
    return this.rest.filter((c) => c.path.startsWith("/api/services/input_boolean/"));
  }

  captureSocket(): FakeSocket | undefined {
    return this.sockets.find((s) => s.subscribed);
  }

  onWsMessage(ws: FakeSocket, msg: Record<string, unknown>): void {
    const id = msg.id;
    const result = (result: unknown, success = true) => ws.emit({ id, type: "result", success, result });
    switch (msg.type) {
      case "auth":
        if (msg.access_token === TOKEN || msg.access_token === ACCESS_TOKEN) ws.emit({ type: "auth_ok", ha_version: HA_VERSION });
        else ws.emit({ type: "auth_invalid", message: "Invalid access token or password" });
        return;
      case "auth/long_lived_access_token":
        result(TOKEN);
        return;
      case "subscribe_events":
        ws.subscribed = true;
        result(null);
        return;
      case "trace/list":
        result([{ item_id: msg.item_id, run_id: `run0${String(msg.item_id).length}`, timestamp: { start: this.clock.iso() } }]);
        return;
      case "trace/get":
        result({ item_id: msg.item_id, run_id: msg.run_id, trace: { "trigger/0": [{ path: "trigger/0" }] } });
        return;
      default:
        return;
    }
  }

  fetch = async (url: string, init: Record<string, unknown> = {}): Promise<FetchResponseLike & { ok: boolean }> => {
    const method = String(init.method ?? "GET");
    const path = url.slice(BASE_URL.length);
    const raw = init.body;
    let body: unknown = raw;
    if (typeof raw === "string" && raw.startsWith("{")) body = JSON.parse(raw);
    this.rest.push({ method, path, body });
    this.timeline.push(`${method} ${path}`);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const authorized = headers.Authorization === `Bearer ${TOKEN}`;
    const reply = (status: number, json: unknown) => ({
      status,
      ok: status >= 200 && status < 300,
      json: async () => json,
    });
    const entityIdAll = (body as { entity_id?: unknown } | undefined)?.entity_id === "all";

    if (method === "GET" && path === "/api/onboarding") {
      return reply(this.opts.onboardingStatus ?? 200, [{ step: "user", done: false }]);
    }
    if (method === "POST" && path === "/api/onboarding/users") return reply(200, { auth_code: "fake-auth-code" });
    if (method === "POST" && path === "/auth/token") {
      return reply(200, { access_token: ACCESS_TOKEN, token_type: "Bearer", refresh_token: "fake-refresh" });
    }
    if (!authorized) return reply(401, { message: "401: Unauthorized" });
    if (method === "GET" && path === "/api/") return reply(200, { message: "API running." });
    if (method === "GET" && path === "/api/config") {
      const n = this.configCalls++;
      const states = this.opts.configStates ?? ["RUNNING"];
      const state = states[Math.min(n, states.length - 1)] as string;
      const automationComponent = n >= (this.opts.automationComponentAfter ?? 0);
      this.lastConfig = { state, automationComponent };
      const components = ["api", "http", "input_boolean", "input_number", ...(automationComponent ? ["automation"] : [])];
      return reply(200, { version: HA_VERSION, state, components });
    }
    if (method === "GET" && path === "/api/states") {
      const statesCall = this.statesLists;
      this.statesLists++;
      if (this.opts.throwOnStatesListCall === this.statesLists) {
        return {
          ok: true,
          get status(): number {
            throw new Error("fake HA: unreadable response");
          },
          json: async () => [],
        };
      }
      const hidden = this.opts.hiddenAutomation;
      const autos = [...this.automations]
        .map(([entity_id, state]) => ({
          entity_id,
          state,
          attributes: { id: entity_id.slice("automation.".length) },
        }))
        .filter((a) => hidden === undefined || a.attributes.id !== hidden.id || statesCall >= hidden.visibleFromCall);
      const helpers = [...this.helpers].map(([entity_id, state]) => ({ entity_id, state, attributes: {} }));
      return reply(200, [...autos, ...helpers]);
    }
    if (path === "/api/services/automation/turn_on") this.configAtTurnOn.push(this.lastConfig);
    if (path === "/api/services/automation/turn_on" || path === "/api/services/automation/turn_off") {
      if (entityIdAll) for (const k of this.automations.keys()) this.automations.set(k, path.endsWith("turn_on") ? "on" : "off");
      return reply(200, []);
    }
    if (path.startsWith("/api/services/input_boolean/")) {
      const index = this.stimulusCount++;
      const entityId = String((body as { entity_id: unknown }).entity_id);
      const oldState = this.helpers.get(entityId) ?? "off";
      const newState = path.endsWith("/turn_on") ? "on" : "off";
      this.helpers.set(entityId, newState);
      const context = { id: `01JCTX${String(index).padStart(4, "0")}`, parent_id: null };
      const capture = this.captureSocket();
      capture?.emit({
        id: 1,
        type: "event",
        event: {
          event_type: "state_changed",
          time_fired: this.clock.iso(),
          origin: "LOCAL",
          context,
          data: {
            entity_id: entityId,
            old_state: { entity_id: entityId, state: oldState, context },
            new_state: { entity_id: entityId, state: newState, context },
          },
        },
      });
      if (index === 0 && this.opts.closeCaptureAfterFirstStimulus === true) capture?.serverClose();
      return reply(200, [{ entity_id: entityId, state: newState, context }]);
    }
    return reply(404, { message: "not found" });
  };
}

// ---------------------------------------------------------------------------------------------
// Fake docker / git

interface ExecCall {
  file: string;
  args: readonly string[];
}

/** A line HA could print that quotes the token; the saved log must hold it redacted. */
const LOG_LINE_WITH_TOKEN = `2026-01-01 12:00:00 WARNING (MainThread) [fake] header Authorization: Bearer ${TOKEN}`;
/** Lines quoting the fake host identity, owner and password in the forms a log could use. */
const LOG_LINES_WITH_HOST = [
  "2026-01-01 12:00:01 INFO (MainThread) [fake] mount C:\\Users\\GhostUser\\hp\\ha-runtime\\s1\\run-1\\config:/config",
  "2026-01-01 12:00:01 INFO (MainThread) [fake] json {\"dir\":\"C:\\\\Users\\\\ghostuser\\\\hp\"} posix /c/Users/GhostUser/hp and c:/users/ghostuser/hp",
  "2026-01-01 12:00:01 INFO (MainThread) [fake] HOMEPATH \\Users\\GhostUser host pumpkin-pc user ghostuser",
  `2026-01-01 12:00:01 INFO (MainThread) [fake] owner hauntproof (Hauntproof Validation) password=${FAKE_PASSWORD} client hauntproof-validation`,
];
const CHECK_CONFIG_OK = `Testing configuration at /config\nchecked on PUMPKIN-PC from C:/Users/GhostUser/hp\n`;
const CHECK_CONFIG_FAILED = `Testing configuration at /config\nFailed config\n  automation: invalid trigger near ${TOKEN}\n`;

function fakeExecFile(ha: FakeHa | null, calls: ExecCall[]): ExecFileFn {
  return async (file, args) => {
    calls.push({ file, args });
    ha?.timeline.push(`${file} ${args.join(" ")}`);
    if (file === "git" && args[0] === "rev-parse") return { stdout: `${GIT_COMMIT}\n`, stderr: "" };
    if (file === "docker" && args[0] === "run" && args.includes("--entrypoint")) {
      if (ha?.opts.checkConfigFails === true) {
        throw Object.assign(new Error("Command failed: docker run"), { code: 1, stdout: CHECK_CONFIG_FAILED, stderr: "" });
      }
      return { stdout: CHECK_CONFIG_OK, stderr: "" };
    }
    if (file === "docker" && args[0] === "logs") {
      return {
        stdout: "",
        stderr: `2026-01-01 12:00:00 INFO (MainThread) [homeassistant.setup] Setup of domain automation took 0.1 seconds\n${LOG_LINE_WITH_TOKEN}\n${LOG_LINES_WITH_HOST.join("\n")}\n`,
      };
    }
    if (file === "docker" && args[0] === "run") return { stdout: `${CONTAINER_ID}\n`, stderr: "" };
    if (file === "docker" && args[0] === "rm") return { stdout: `${CONTAINER_ID}\n`, stderr: "" };
    throw new Error(`unexpected command ${file} ${args.join(" ")}`);
  };
}

// ---------------------------------------------------------------------------------------------
// Harness

const tempRoots: string[] = [];

afterEach(() => {
  for (const d of tempRoots.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Harness {
  root: string;
  resultsDir: string;
  runtimeRoot: string;
  envPath: string;
  clock: FakeClock;
  ha: FakeHa;
  exec: ExecCall[];
  logs: string[];
  deps: OrchestrateDeps;
}

function harness(def: ScenarioDefinition, opts: FakeHaOptions = {}, extra: OrchestrateDeps = {}): Harness {
  const root = mkdtempSync(join(tmpdir(), "hp-orchestrate-"));
  tempRoots.push(root);
  const resultsDir = join(root, "results");
  const runtimeRoot = join(root, "ha-runtime");
  const envPath = join(root, ".env");
  writeFileSync(envPath, `HP_HA_DIGEST=${DIGEST}\nHP_HA_BASE_URL=${BASE_URL}\n`, "utf8");
  const clock = new FakeClock();
  const ha = new FakeHa(clock, def, opts);
  const exec: ExecCall[] = [];
  const logs: string[] = [];
  const deps: OrchestrateDeps = {
    execFile: fakeExecFile(ha, exec),
    fetch: ha.fetch,
    WebSocket: ha.WebSocket,
    now: clock.now,
    sleep: clock.sleep,
    log: (line) => logs.push(line),
    resultsDir,
    runtimeRoot,
    repoRoot: root,
    envPath,
    baseUrl: BASE_URL,
    pollMs: 1000,
    wsTimeoutMs: 2000,
    nodeVersion: "v22.0.0",
    host: FAKE_HOST,
    password: () => FAKE_PASSWORD,
    ...extra,
  };
  return { root, resultsDir, runtimeRoot, envPath, clock, ha, exec, logs, deps };
}

function readHaJson(r: RunScenarioResult): Record<string, unknown> {
  if (r.runDir === null) throw new Error("no run directory");
  const read = readRunFile(r.runDir, RUN_FILES.haJson);
  if (!read.ok) throw new Error(`ha.json: ${read.reason}`);
  return read.value as Record<string, unknown>;
}

/** No Run file and no log line holds the HA_Token or the onboarding access token. */
function expectNoSecrets(h: Harness, r: RunScenarioResult): void {
  if (r.runDir !== null) {
    const files = filesUnder(r.runDir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(f.text.includes(TOKEN), f.path).toBe(false);
      expect(f.text.includes(ACCESS_TOKEN), f.path).toBe(false);
    }
  }
  expect(h.logs.length).toBeGreaterThan(0);
  for (const line of h.logs) {
    expect(line.includes(TOKEN), line).toBe(false);
    expect(line.includes(ACCESS_TOKEN), line).toBe(false);
  }
  expect(String(r.reason ?? "").includes(TOKEN)).toBe(false);
}

function dockerCalls(h: Harness, sub: string): ExecCall[] {
  return h.exec.filter((c) => c.file === "docker" && c.args[0] === sub);
}

/** `docker run -d ...`: the HA container itself. */
function haContainerRuns(h: Harness): ExecCall[] {
  return dockerCalls(h, "run").filter((c) => c.args.includes("-d"));
}

/** `docker run --rm ... --entrypoint ... check_config`: the one-off config check. */
function checkConfigRuns(h: Harness): ExecCall[] {
  return dockerCalls(h, "run").filter((c) => c.args.includes("--entrypoint") && c.args.includes("check_config"));
}

// ---------------------------------------------------------------------------------------------

describe("completed Run (Requirements 12.2, 12.3, 12.9, 14.1)", () => {
  it.each(p0Ids())("%s: ha.json passes the schema check and carries the hash, commit and windowEndMs", async (id) => {
    const def = loadOk(id);
    const h = harness(def);
    const r = await runScenarioOnHa(id, h.deps);

    expect(r).toMatchObject({ ok: true, scenarioId: id, run: 1, status: "completed", reason: null });
    expect(r.runDir).toBe(join(h.resultsDir, id, "run-1"));

    const haJson = readHaJson(r);
    const checked = checkHaRunFile(haJson, { scenarioId: id, run: 1 });
    expect(checked.ok, checked.ok ? "" : checked.error).toBe(true);
    expect(haJson.scenarioSha256).toBe(def.scenarioSha256);
    expect(haJson.gitCommit).toBe(GIT_COMMIT);
    expect(haJson.windowEndMs).toBe(def.json.schedule.endMs);
    expect(haJson.imageDigest).toBe(DIGEST);
    expect(haJson.haVersion).toBe(HA_VERSION);
    expect(haJson.nodeVersion).toBe("v22.0.0");
    expect(haJson.statusReason).toBeNull();
    expect((haJson.driverCalls as unknown[]).length).toBe(def.json.schedule.stimuli.length);
    expect(haJson.safetyStop).toMatchObject({ reason: "schedule_end", offsetMs: def.json.schedule.endMs });
    expect(typeof haJson.t0HaIso).toBe("string");

    // git ran in the injected repo root; docker started once and was removed once.
    const git = h.exec.find((c) => c.file === "git");
    expect(git?.args).toEqual(["rev-parse", "HEAD"]);
    expect(haContainerRuns(h)).toHaveLength(1);
    expect(checkConfigRuns(h)).toHaveLength(1);
    expect(dockerCalls(h, "rm")).toEqual([{ file: "docker", args: ["rm", "-f", CONTAINER_ID] }]);
    expect(dockerCalls(h, "pull")).toEqual([]);
    expect(haJson.files).toMatchObject({
      haCheckConfig: RUN_FILES.haCheckConfig,
      haContainerLog: RUN_FILES.haContainerLog,
    });

    // The other Run_Record files exist; the scenario copy is byte-identical to the definition.
    const runDir = r.runDir as string;
    expect(readRunFile(runDir, RUN_FILES.rawCapture).ok).toBe(true);
    expect(readFileSync(join(runDir, "scenario", `${id}.json`))).toEqual(readFileSync(join(SCENARIOS_DIR, `${id}.json`)));
    expect(readFileSync(join(runDir, "scenario", `${id}.yaml`), "utf8")).toBe(def.automationsYaml);
    expect(existsSync(join(runDir, "generated", "automations.yaml"))).toBe(true);
    const traceFiles = filesUnder(join(runDir, "ha-traces"));
    expect(traceFiles).toHaveLength(h.ha.automations.size);

    // The Sim_Side loader accepts the Run as a completed Run of the current Scenario_Hash.
    const loaded = loadRuns(h.resultsDir, [def]);
    expect(loaded.schemaErrors).toEqual([]);
    expect(loaded.runs.map((x) => [x.run, x.status, x.reason])).toEqual([[1, "completed", null]]);

    expectNoSecrets(h, r);
  });
});

describe("run numbering (Requirement 12.2)", () => {
  it("takes one more than the highest existing run-<n> and leaves existing directories alone", async () => {
    const id = "s2-single";
    const def = loadOk(id);
    const h = harness(def);
    const scenarioDir = join(h.resultsDir, id);
    for (const n of [1, 2, 5]) mkdirSync(join(scenarioDir, `run-${n}`), { recursive: true });
    const marker = join(scenarioDir, "run-2", "ha.json");
    writeFileSync(marker, "earlier run\n", "utf8");

    const r = await runScenarioOnHa(id, h.deps);

    expect(r.run).toBe(6);
    expect(r.runDir).toBe(join(scenarioDir, "run-6"));
    expect(checkHaRunFile(readHaJson(r), { scenarioId: id, run: 6 }).ok).toBe(true);
    expect(readFileSync(marker, "utf8")).toBe("earlier run\n");
    expect(readdirSync(join(scenarioDir, "run-1"))).toEqual([]);
    expect(readdirSync(join(scenarioDir, "run-5"))).toEqual([]);
    expect(readdirSync(scenarioDir).sort()).toEqual(["run-1", "run-2", "run-5", "run-6"]);
    // A fresh runtime directory per Run, numbered like the Run.
    expect(existsSync(join(h.runtimeRoot, id, "run-6", "config", "configuration.yaml"))).toBe(true);
  });
});

describe("failed Runs still write ha.json (Requirements 2.6, 8.5, 9.5)", () => {
  it("a startup timeout fails the Run with the reason and still removes the container", async () => {
    const id = "s2-single";
    const def = loadOk(id);
    const h = harness(def, { onboardingStatus: 502 }, { startupTimeoutMs: 3000 });
    const r = await runScenarioOnHa(id, h.deps);

    expect(r).toMatchObject({ ok: false, run: 1, status: "failed" });
    expect(r.reason).toBe("startup_timeout:onboarding (http 502)");
    const haJson = readHaJson(r);
    expect(checkHaRunFile(haJson, { scenarioId: id, run: 1 }).ok).toBe(true);
    expect(haJson).toMatchObject({ status: "failed", statusReason: r.reason, scenarioSha256: def.scenarioSha256 });
    expect(haJson.warnings).toContain("safety_stop: skipped, no HA_Token for this container");
    // No onboarding, no stimulus; the container is removed.
    expect(h.ha.rest.every((c) => c.path === "/api/onboarding")).toBe(true);
    expect(h.clock.t - START_MS).toBeGreaterThanOrEqual(3000);
    expect(dockerCalls(h, "rm")).toEqual([{ file: "docker", args: ["rm", "-f", CONTAINER_ID] }]);
    expectNoSecrets(h, r);
  });

  it("a Capture close before the window end fails the Run with the close time", async () => {
    const id = "s2-single";
    const def = loadOk(id);
    const h = harness(def, { closeCaptureAfterFirstStimulus: true });
    const r = await runScenarioOnHa(id, h.deps);

    expect(r).toMatchObject({ ok: false, run: 1, status: "failed" });
    expect(r.reason).toMatch(/^capture:websocket closed at \d{4}-\d\d-\d\dT[\d:.]+Z before the Observation_Window end$/);
    const haJson = readHaJson(r);
    expect(checkHaRunFile(haJson, { scenarioId: id, run: 1 }).ok).toBe(true);
    expect(haJson).toMatchObject({ status: "failed", statusReason: r.reason, gitCommit: GIT_COMMIT });
    // The Raw_Capture up to the close is kept, and teardown still ran.
    expect(readRunFile(r.runDir as string, RUN_FILES.rawCapture).ok).toBe(true);
    expect(h.ha.rest.filter((c) => c.path === "/api/services/automation/turn_off")).toHaveLength(1);
    expect(dockerCalls(h, "rm")).toHaveLength(1);
    expectNoSecrets(h, r);
  });

  it("teardown (Safety_Stop, then docker rm -f) runs after an unexpected exception", async () => {
    const id = "s2-single";
    const def = loadOk(id);
    // Call 1 is the readiness wait (which treats an unreadable response as "not yet"); call 2
    // is the automation list, which must surface as an unexpected exception.
    const h = harness(def, { throwOnStatesListCall: 2 });
    const r = await runScenarioOnHa(id, h.deps);

    expect(r).toMatchObject({ ok: false, run: 1, status: "failed" });
    expect(r.reason).toBe("unexpected:fake HA: unreadable response");
    const haJson = readHaJson(r);
    expect(checkHaRunFile(haJson, { scenarioId: id, run: 1 }).ok).toBe(true);
    expect(haJson).toMatchObject({ status: "failed", statusReason: r.reason });
    expect(haJson.safetyStop).toMatchObject({ reason: "error" });

    expect(h.ha.stimulusCalls()).toEqual([]);
    const off = h.ha.timeline.indexOf("POST /api/services/automation/turn_off");
    const rm = h.ha.timeline.indexOf(`docker rm -f ${CONTAINER_ID}`);
    expect(off).toBeGreaterThanOrEqual(0);
    expect(rm).toBeGreaterThan(off);
    expectNoSecrets(h, r);
  });
});

describe("unmapped stimulus (Requirement 6.10)", () => {
  it("returns the mapping error and starts no Run, no container and no HA call", async () => {
    const id = "s2-single";
    const good = loadOk(id);
    const light = good.json.helpers.find((x) => x.role === "light");
    if (light === undefined) throw new Error(`${id} has no light Helper`);

    // A copy of the definition whose first stimulus targets the light Helper (no mapping row).
    const h = harness(good);
    const scenariosDir = join(h.root, "scenarios");
    mkdirSync(scenariosDir);
    const json = structuredClone(good.json);
    const first = json.schedule.stimuli[0];
    if (first === undefined) throw new Error(`${id} has no stimulus`);
    first.entityId = light.entityId;
    writeFileSync(join(scenariosDir, `${id}.json`), JSON.stringify(json, null, 2), "utf8");
    copyFileSync(join(SCENARIOS_DIR, `${id}.yaml`), join(scenariosDir, `${id}.yaml`));
    // The definition itself loads: the refusal comes from the Command_Mapping.
    loadOk(id, scenariosDir);

    const r = await runScenarioOnHa(id, { ...h.deps, scenariosDir });

    expect(r).toMatchObject({ ok: false, run: null, runDir: null, status: "failed" });
    expect(r.error).toEqual({ code: "unmapped_stimulus", stimulus: first });
    expect(r.reason).toMatch(/^mapping:unmapped_stimulus /);
    expect(r.reason).toContain(light.entityId);
    expect(h.exec).toEqual([]);
    expect(h.ha.rest).toEqual([]);
    expect(h.ha.sockets).toEqual([]);
    expect(existsSync(h.resultsDir)).toBe(false);
    expect(existsSync(h.runtimeRoot)).toBe(false);
    expectNoSecrets(h, r);
  });
});

// ---------------------------------------------------------------------------------------------
// Readiness after the API answers, check_config and the saved container log (S1 run-1 fix).

/** The Scenario's automation item ids plus the Sensor_Reporter for lux Scenarios, as the fake HA loads them. */
function automationIds(h: Harness): string[] {
  return [...h.ha.automations.keys()].map((k) => k.slice("automation.".length));
}

function turnOnCalls(h: Harness): RestCall[] {
  return h.ha.rest.filter((c) => c.path === "/api/services/automation/turn_on");
}

describe("readiness waits for RUNNING and the automations before enableAutomations", () => {
  it("/api/config STARTING then RUNNING: automation.turn_on is called only after RUNNING", async () => {
    const id = "s1";
    const h = harness(loadOk(id), { configStates: ["NOT_RUNNING", "STARTING", "STARTING", "RUNNING"] });
    const r = await runScenarioOnHa(id, h.deps);
    expect(r).toMatchObject({ ok: true, status: "completed" });
    expect(h.ha.configAtTurnOn).toEqual([{ state: "RUNNING", automationComponent: true }]);
    expect(h.ha.rest.filter((c) => c.path === "/api/config").length).toBeGreaterThanOrEqual(4);
    expectNoSecrets(h, r);
  });

  it("the automation component missing until late: waits, then proceeds", async () => {
    const id = "s2-single";
    const h = harness(loadOk(id), { automationComponentAfter: 5 });
    const r = await runScenarioOnHa(id, h.deps);
    expect(r).toMatchObject({ ok: true, status: "completed" });
    expect(h.ha.configAtTurnOn).toEqual([{ state: "RUNNING", automationComponent: true }]);
    expect(h.ha.rest.filter((c) => c.path === "/api/config")).toHaveLength(6);
  });

  it("an expected automation entity missing until late: waits, then proceeds", async () => {
    const id = "s1";
    const h = harness(loadOk(id), { hiddenAutomation: { id: "sensor_reporter", visibleFromCall: 3 } });
    const r = await runScenarioOnHa(id, h.deps);
    expect(r).toMatchObject({ ok: true, status: "completed" });
    const turnOn = h.ha.timeline.indexOf("POST /api/services/automation/turn_on");
    const statesBefore = h.ha.timeline.slice(0, turnOn).filter((x) => x === "GET /api/states");
    // Three polls without it, one with it, then the automation list.
    expect(statesBefore).toHaveLength(5);
  });

  it("an expected automation entity that never appears fails the Run with automations_not_loaded naming it", async () => {
    const id = "s1";
    const def = loadOk(id);
    const h0 = harness(def);
    const missing = automationIds(h0).sort()[0] as string;
    const h = harness(def, { hiddenAutomation: { id: missing, visibleFromCall: Infinity } }, { startupTimeoutMs: 5000 });
    const r = await runScenarioOnHa(id, h.deps);
    expect(r).toMatchObject({ ok: false, status: "failed", reason: `automations_not_loaded: missing ${missing}` });
    const haJson = readHaJson(r);
    expect(checkHaRunFile(haJson, { scenarioId: id, run: 1 }).ok).toBe(true);
    expect(turnOnCalls(h)).toEqual([]);
    expect(h.ha.stimulusCalls()).toEqual([]);
    expect(dockerCalls(h, "rm")).toHaveLength(1);
    expectNoSecrets(h, r);
  });

  it("a state that never becomes RUNNING fails the Run with ha_not_running", async () => {
    const id = "s3";
    const h = harness(loadOk(id), { configStates: ["STARTING"] }, { startupTimeoutMs: 5000 });
    const r = await runScenarioOnHa(id, h.deps);
    expect(r).toMatchObject({ ok: false, status: "failed", reason: "ha_not_running (last state STARTING)" });
    expect(checkHaRunFile(readHaJson(r), { scenarioId: id, run: 1 }).ok).toBe(true);
    expect(turnOnCalls(h)).toEqual([]);
    expect(h.ha.stimulusCalls()).toEqual([]);
    expectNoSecrets(h, r);
  });
});

describe("check_config before HA starts", () => {
  it("runs in the pinned image on the prepared config dir and saves its output", async () => {
    const id = "s1";
    const h = harness(loadOk(id));
    const r = await runScenarioOnHa(id, h.deps);
    expect(r.ok).toBe(true);
    const [check] = checkConfigRuns(h);
    const configDir = join(h.runtimeRoot, id, "run-1", "config");
    expect(check?.args).toContain(`${configDir}:/config`);
    expect(check?.args).toContain(`ghcr.io/home-assistant/home-assistant@${DIGEST}`);
    expect(check?.args.slice(-6)).toEqual(["-m", "homeassistant", "--script", "check_config", "-c", "/config"]);
    // check_config runs before the HA container starts.
    const order = h.exec.map((c) => c.args.join(" "));
    expect(order.findIndex((a) => a.includes("check_config"))).toBeLessThan(order.findIndex((a) => a.startsWith("run -d")));
    const saved = readFileSync(join(r.runDir as string, RUN_FILES.haCheckConfig), "utf8");
    expect(saved).toContain("Testing configuration at /config");
  });

  it("an error report fails the Run with ha_config_invalid, starts no HA container and saves the redacted output", async () => {
    const id = "s1";
    const def = loadOk(id);
    const h = harness(def, { checkConfigFails: true });
    const r = await runScenarioOnHa(id, h.deps);
    expect(r).toMatchObject({ ok: false, status: "failed", reason: "ha_config_invalid: Failed config" });
    expect(haContainerRuns(h)).toEqual([]);
    expect(dockerCalls(h, "rm")).toEqual([]);
    expect(dockerCalls(h, "logs")).toEqual([]);
    expect(h.ha.rest).toEqual([]);
    const haJson = readHaJson(r);
    expect(checkHaRunFile(haJson, { scenarioId: id, run: 1 }).ok).toBe(true);
    expect(haJson.files).toMatchObject({ haCheckConfig: RUN_FILES.haCheckConfig });
    expect((haJson.files as Record<string, unknown>).haContainerLog).toBeUndefined();
    expect(haJson.warnings).toContain("check_config: Failed config");
    const saved = readFileSync(join(r.runDir as string, RUN_FILES.haCheckConfig), "utf8");
    expect(saved).toContain("Failed config");
    expect(saved).toContain("[REDACTED]");
    expect(saved.includes(TOKEN)).toBe(false);
    expectNoSecrets(h, r);
  });
});

describe("container log saved before docker rm -f", () => {
  const cases: [string, FakeHaOptions, OrchestrateDeps][] = [
    ["completed", {}, {}],
    ["failed (ha_not_running)", { configStates: ["STARTING"] }, { startupTimeoutMs: 5000 }],
    ["failed (startup timeout before onboarding)", { onboardingStatus: 502 }, { startupTimeoutMs: 3000 }],
  ];
  it.each(cases)("%s Run: docker logs runs before docker rm -f and the saved log is redacted", async (_name, opts, extra) => {
    const id = "s2-single";
    const h = harness(loadOk(id), opts, extra);
    const r = await runScenarioOnHa(id, h.deps);
    const logs = h.ha.timeline.indexOf(`docker logs ${CONTAINER_ID}`);
    const rm = h.ha.timeline.indexOf(`docker rm -f ${CONTAINER_ID}`);
    expect(logs).toBeGreaterThanOrEqual(0);
    expect(rm).toBeGreaterThan(logs);
    const haJson = readHaJson(r);
    expect(checkHaRunFile(haJson, { scenarioId: id, run: 1 }).ok).toBe(true);
    expect(haJson.files).toMatchObject({ haContainerLog: RUN_FILES.haContainerLog });
    const saved = readFileSync(join(r.runDir as string, RUN_FILES.haContainerLog), "utf8");
    expect(saved).toContain("Setup of domain automation");
    expect(saved).toContain("Authorization: Bearer [REDACTED]");
    expect(saved.includes(TOKEN)).toBe(false);
    expectNoSecrets(h, r);
  });
});

describe("generated configuration.yaml logger block", () => {
  it("keeps default warning and raises setup, config and automation to info", async () => {
    const id = "s1";
    const h = harness(loadOk(id));
    const r = await runScenarioOnHa(id, h.deps);
    const text = readFileSync(join(r.runDir as string, "generated", "configuration.yaml"), "utf8");
    expect(text).toContain(
      [
        "logger:",
        "  default: warning",
        "  logs:",
        "    homeassistant.setup: info",
        "    homeassistant.config: info",
        "    homeassistant.components.automation: info",
      ].join("\n"),
    );
    // The same bytes went into the runtime config HA read.
    expect(readFileSync(join(h.runtimeRoot, id, "run-1", "config", "configuration.yaml"), "utf8")).toBe(text);
  });
});

describe("privacy scrubber on saved logs (host identity, onboarding owner)", () => {
  /** No form of the fake host identity, owner name or password is left in `text`. */
  function expectScrubbed(text: string, label: string): void {
    const lower = text.toLowerCase();
    expect(lower.includes("ghostuser"), label).toBe(false);
    expect(lower.includes("pumpkin-pc"), label).toBe(false);
    expect(text.includes("Hauntproof Validation"), label).toBe(false);
    // The bare owner username; `hauntproof.ha-run/1`, `hauntproof-validation` and path segments are not it.
    expect(/(?<![\w\-\\/.@])hauntproof(?![\w\-\\/.@])/.test(text), label).toBe(false);
    expect(text.includes(FAKE_PASSWORD), label).toBe(false);
  }

  it("the saved container log and check_config output hold placeholders, not the planted values", async () => {
    const id = "s1";
    const h = harness(loadOk(id));
    const r = await runScenarioOnHa(id, h.deps);
    expect(r.ok).toBe(true);
    const log = readFileSync(join(r.runDir as string, RUN_FILES.haContainerLog), "utf8");
    expectScrubbed(log, RUN_FILES.haContainerLog);
    expect(log).toContain("mount <USER_PATH>\\hp\\ha-runtime\\s1\\run-1\\config:/config");
    expect(log).toContain('json {"dir":"<USER_PATH>\\\\hp"} posix <USER_PATH>/hp and <USER_PATH>/hp');
    expect(log).toContain("HOMEPATH <USER_PATH> host <HOSTNAME> user <REDACTED>");
    expect(log).toContain("owner <HA_USER> (<HA_USER>) password=[REDACTED] client hauntproof-validation");
    const check = readFileSync(join(r.runDir as string, RUN_FILES.haCheckConfig), "utf8");
    expectScrubbed(check, RUN_FILES.haCheckConfig);
    expect(check).toContain("checked on <HOSTNAME> from <USER_PATH>/hp");
    // Nothing else in the Run directory or the console holds the planted values.
    for (const f of filesUnder(r.runDir as string)) expectScrubbed(f.text, f.path);
    for (const line of h.logs) expectScrubbed(line, line);
    expectNoSecrets(h, r);
  });

  it("a docker error quoting the runtime path is scrubbed in ha.json reason and warnings", async () => {
    const id = "s1";
    const def = loadOk(id);
    const h = harness(def, {}, {
      execFile: async (file, args) => {
        if (file === "git") return { stdout: `${GIT_COMMIT}\n`, stderr: "" };
        throw Object.assign(new Error("Command failed: docker run"), {
          code: 125,
          stdout: "",
          stderr: "docker: invalid mount C:\\Users\\GhostUser\\hp:/config on PUMPKIN-PC\n",
        });
      },
    });
    const r = await runScenarioOnHa(id, h.deps);
    expect(r.status).toBe("failed");
    expect(r.reason).toContain("<USER_PATH>\\hp:/config on <HOSTNAME>");
    const haJson = readHaJson(r);
    expectScrubbed(JSON.stringify(haJson), "ha.json");
    for (const f of filesUnder(r.runDir as string)) expectScrubbed(f.text, f.path);
  });

  it("makePrivacyScrubber: separator forms, case, word edges and POSIX homes", () => {
    const s = makePrivacyScrubber({ ...FAKE_HOST, haUsername: "hauntproof", haDisplayName: "Hauntproof Validation" });
    expect(s("C:\\Users\\GhostUser\\x C:/users/ghostuser/y c:\\\\Users\\\\GHOSTUSER\\\\z /mnt/c/Users/GhostUser")).toBe(
      "<USER_PATH>\\x <USER_PATH>/y <USER_PATH>\\\\z <USER_PATH>",
    );
    // Word edges: a longer name containing the user name or hostname stays.
    expect(s("GhostUsers PUMPKIN-PC2 ghostuser")).toBe("GhostUsers PUMPKIN-PC2 <REDACTED>");
    // The repository and package names are not the owner username.
    expect(s("@hauntproof/engine hauntproof-validation /repo/hauntproof/validation user hauntproof")).toBe(
      "@hauntproof/engine hauntproof-validation /repo/hauntproof/validation user <HA_USER>",
    );
    const posix = makePrivacyScrubber({ homedir: "/home/ghost", username: "ghost", hostname: "box1" });
    expect(posix("/home/ghost/hp on box1 by ghost; /home/ghosts stays")).toBe("<USER_PATH>/hp on <HOSTNAME> by <REDACTED>; /home/ghosts stays");
    // Nothing to scrub: text unchanged byte for byte.
    expect(makePrivacyScrubber({})("2026-01-01 state on 360.0")).toBe("2026-01-01 state on 360.0");
  });
});
