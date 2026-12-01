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
import { RUN_FILES, runScenarioOnHa } from "../scripts/lib/orchestrate.mjs";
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
  /** The first `GET /api/states` returns a response whose `status` throws. */
  throwOnFirstStatesList?: boolean;
  /** The server closes the Capture socket right after the first stimulus. */
  closeCaptureAfterFirstStimulus?: boolean;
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

  constructor(
    private readonly clock: FakeClock,
    def: ScenarioDefinition,
    private readonly opts: FakeHaOptions = {},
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
    if (method === "GET" && path === "/api/config") return reply(200, { version: HA_VERSION });
    if (method === "GET" && path === "/api/states") {
      this.statesLists++;
      if (this.opts.throwOnFirstStatesList === true && this.statesLists === 1) {
        return {
          ok: true,
          get status(): number {
            throw new Error("fake HA: unreadable response");
          },
          json: async () => [],
        };
      }
      const autos = [...this.automations].map(([entity_id, state]) => ({
        entity_id,
        state,
        attributes: { id: entity_id.slice("automation.".length) },
      }));
      const helpers = [...this.helpers].map(([entity_id, state]) => ({ entity_id, state, attributes: {} }));
      return reply(200, [...autos, ...helpers]);
    }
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

function fakeExecFile(ha: FakeHa | null, calls: ExecCall[]): ExecFileFn {
  return async (file, args) => {
    calls.push({ file, args });
    ha?.timeline.push(`${file} ${args.join(" ")}`);
    if (file === "git" && args[0] === "rev-parse") return { stdout: `${GIT_COMMIT}\n`, stderr: "" };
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
    expect(dockerCalls(h, "run")).toHaveLength(1);
    expect(dockerCalls(h, "rm")).toEqual([{ file: "docker", args: ["rm", "-f", CONTAINER_ID] }]);
    expect(dockerCalls(h, "pull")).toEqual([]);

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
    const h = harness(def, { throwOnFirstStatesList: true });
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
