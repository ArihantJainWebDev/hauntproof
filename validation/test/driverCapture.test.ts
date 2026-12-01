// Unit tests for the HA_Side Driver, Capture and traces (task 10.8).
// Requirements: 6.15, 7.4, 7.6, 7.7, 7.8, 7.9, 8.1, 8.2, 8.3, 8.4, 8.6, 8.7, 8.8, 9.1, 9.4, 9.5,
// 9.6, 10.2.
//
// Everything runs against injected fakes: a fake `fetch` that models an HA_Instance (automation
// `on`/`off` state, Helper state, service-call context ids), a fake WebSocket driven by the test,
// and a fake clock whose `sleep` advances virtual time. Nothing touches Docker or the network.
// Expected times are read from each Scenario_Definition's `schedule`, never typed here.
// The planted HA_Token is built at runtime so this file holds no Token_Like_String literal.
import { beforeEach, describe, expect, it } from "vitest";
import { FLIP_LIMIT, openCapture } from "../scripts/lib/capture.mjs";
import type { CaptureHandle } from "../scripts/lib/capture.mjs";
import {
  LATE_WARNING_MS,
  SAFETY_TIMEOUT_MS,
  enableAutomations,
  runSchedule,
  safetyStop,
} from "../scripts/lib/driver.mjs";
import type {
  DriverContext,
  DriverDeps,
  DriverResponse,
  EnableAutomationsResult,
  RunScheduleResult,
} from "../scripts/lib/driver.mjs";
import { fetchTraces } from "../scripts/lib/traces.mjs";
import { listP0, loadScenario } from "../src/scenario.mjs";
import type { ScenarioDefinition } from "../src/scenario.mjs";

/** The read-only state list path the fake HA answers (GET only). */
const STATES_PATH = "/api/states";
const TURN_ON_PATH = "/api/services/automation/turn_on";
const TURN_OFF_PATH = "/api/services/automation/turn_off";
const STIMULUS_PREFIX = "/api/services/input_boolean/";
const BASE_URL = "http://127.0.0.1:8123";
const START_MS = Date.UTC(2026, 0, 1, 12, 0, 0);

/** A JWT-shaped string like a real HA long-lived token, built at runtime. */
function plantedJwt(): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iss: "driver-capture-test", iat: 1 })).toString("base64url");
  const signature = ["c2ln", "bmF0", "dXJl", "X2Rj", "dA"].join("");
  return [header, payload, signature].join(".");
}
const TOKEN = plantedJwt();

function loadOk(id: string): ScenarioDefinition {
  const r = loadScenario(id);
  if (!r.ok) throw new Error(`loadScenario(${id}) failed: ${r.error}`);
  return r.def;
}

function p0Ids(): string[] {
  const r = listP0();
  if (!r.ok) throw new Error(`listP0 failed: ${r.error}`);
  return r.ids;
}

function lightOf(def: ScenarioDefinition): string {
  const h = def.json.helpers.find((x) => x.role === "light");
  if (h === undefined) throw new Error(`${def.json.id} has no light Helper`);
  return h.entityId;
}

/** Let pending promise callbacks and timers run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
}

// ---------------------------------------------------------------------------------------------
// Fake clock

class FakeClock {
  t = START_MS;
  /** Extra virtual milliseconds added to the next sleeps, one value per sleep. */
  overshoot: number[] = [];
  now = (): number => this.t;
  sleep = async (ms: number): Promise<void> => {
    this.t += ms + (this.overshoot.shift() ?? 0);
  };
  iso(offsetMs = 0): string {
    return new Date(this.t + offsetMs).toISOString();
  }
}

// ---------------------------------------------------------------------------------------------
// Fake WebSocket

type Listener = (e: { data: unknown }) => void;
const sockets: FakeSocket[] = [];

class FakeSocket {
  readonly url: string;
  readonly sent: Record<string, unknown>[] = [];
  closedByClient = false;
  private readonly listeners: Record<string, Listener[]> = { message: [], close: [], error: [] };
  constructor(url: string) {
    this.url = url;
    sockets.push(this);
  }
  addEventListener(type: string, listener: Listener): void {
    (this.listeners[type] ??= []).push(listener);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.closedByClient = true;
  }
  /** Server → client message. */
  emit(msg: unknown): void {
    for (const l of this.listeners.message ?? []) l({ data: JSON.stringify(msg) });
  }
  /** Server closes the connection. */
  serverClose(): void {
    for (const l of this.listeners.close ?? []) l({ data: undefined });
  }
}

/** HA's handshake up to the subscription result. */
function handshake(ws: FakeSocket): void {
  ws.emit({ type: "auth_required", ha_version: "2026.1.0" });
  ws.emit({ type: "auth_ok", ha_version: "2026.1.0" });
  ws.emit({ id: 1, type: "result", success: true, result: null });
}

/** A `state_changed` event message of the subscription. */
function stateChanged(
  entityId: string,
  oldState: string,
  newState: string,
  timeFired: string,
  context: { id: string; parent_id: string | null },
  opts: { contextOnNewStateOnly?: boolean } = {},
): Record<string, unknown> {
  const event: Record<string, unknown> = {
    event_type: "state_changed",
    time_fired: timeFired,
    origin: "LOCAL",
    data: {
      entity_id: entityId,
      old_state: { entity_id: entityId, state: oldState, context },
      new_state: { entity_id: entityId, state: newState, context },
    },
  };
  if (opts.contextOnNewStateOnly !== true) event.context = context;
  return { id: 1, type: "event", event };
}

function startCapture(def: ScenarioDefinition, clock: FakeClock): { capture: CaptureHandle; ws: FakeSocket } {
  const before = sockets.length;
  const capture = openCapture(def, { token: TOKEN }, { WebSocket: FakeSocket, now: clock.now });
  const ws = sockets[before];
  if (ws === undefined) throw new Error("openCapture did not open a socket");
  return { capture, ws };
}

// ---------------------------------------------------------------------------------------------
// Fake HA (REST)

interface FakeCall {
  method: string;
  path: string;
  body: unknown;
  authorization: string | undefined;
  /** Clock time of the request. */
  atMs: number;
  /** Automation states at the time of the request. */
  automations: Record<string, string>;
}

interface FakeHaOptions {
  /** Automation entity → state. Shared between fakes to model state HA keeps across Runs. */
  store: Map<string, string>;
  /** Automations `turn_on` leaves `off`. */
  stuckOff?: string[];
  turnOnStatus?: number;
  /** HTTP status of the n-th stimulus call (0-based); default 200. */
  stimulusStatus?: (index: number) => number;
}

class FakeHa {
  readonly calls: FakeCall[] = [];
  readonly helpers = new Map<string, string>();
  /** Socket of the Capture, so stimuli echo as `state_changed` events. */
  ws: FakeSocket | null = null;
  /** Called for each stimulus after the state change; the default emits the `state_changed` event. */
  onStimulus: (index: number, entityId: string, oldState: string, newState: string, contextId: string) => void;
  private stimulusCount = 0;

  constructor(
    private readonly clock: FakeClock,
    private readonly opts: FakeHaOptions,
    def?: ScenarioDefinition,
  ) {
    for (const h of def?.json.helpers ?? []) this.helpers.set(h.entityId, String(h.initial));
    this.onStimulus = (_i, entityId, oldState, newState, contextId) => {
      this.ws?.emit(stateChanged(entityId, oldState, newState, this.clock.iso(), { id: contextId, parent_id: null }));
    };
  }

  stimulusCalls(): FakeCall[] {
    return this.calls.filter((c) => c.path.startsWith(STIMULUS_PREFIX));
  }

  callsTo(path: string): FakeCall[] {
    return this.calls.filter((c) => c.path === path);
  }

  fetch = async (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ): Promise<DriverResponse> => {
    const path = url.slice(BASE_URL.length);
    const body: unknown = init.body === undefined ? undefined : JSON.parse(init.body);
    this.calls.push({
      method: init.method,
      path,
      body,
      authorization: init.headers.Authorization,
      atMs: this.clock.t,
      automations: Object.fromEntries(this.opts.store),
    });
    const reply = (status: number, json: unknown): DriverResponse => ({ status, json: async () => json });
    const entityIdAll = (body as { entity_id?: unknown } | undefined)?.entity_id === "all";

    if (init.method === "GET" && path === STATES_PATH) {
      const autos = [...this.opts.store].map(([entity_id, state]) => ({
        entity_id,
        state,
        attributes: { id: entity_id.slice("automation.".length) },
      }));
      const helpers = [...this.helpers].map(([entity_id, state]) => ({ entity_id, state, attributes: {} }));
      return reply(200, [...autos, ...helpers]);
    }
    if (path === TURN_ON_PATH) {
      const status = this.opts.turnOnStatus ?? 200;
      if (status === 200 && entityIdAll) {
        for (const id of this.opts.store.keys()) {
          if (!(this.opts.stuckOff ?? []).includes(id)) this.opts.store.set(id, "on");
        }
      }
      return reply(status, []);
    }
    if (path === TURN_OFF_PATH) {
      if (entityIdAll) for (const id of this.opts.store.keys()) this.opts.store.set(id, "off");
      return reply(200, []);
    }
    if (path.startsWith(STIMULUS_PREFIX)) {
      const index = this.stimulusCount++;
      const status = this.opts.stimulusStatus?.(index) ?? 200;
      if (status !== 200) return reply(status, { message: "Internal Server Error" });
      const entityId = String((body as { entity_id: unknown }).entity_id);
      const oldState = this.helpers.get(entityId) ?? "off";
      const newState = path.endsWith("/turn_on") ? "on" : "off";
      this.helpers.set(entityId, newState);
      const contextId = `01JCTX${String(index).padStart(4, "0")}`;
      this.onStimulus(index, entityId, oldState, newState, contextId);
      return reply(200, [{ entity_id: entityId, state: newState, context: { id: contextId, parent_id: null } }]);
    }
    return reply(404, { message: "not found" });
  };
}

function automationStore(def: ScenarioDefinition | null, state: "on" | "off"): Map<string, string> {
  const ids = def === null ? [] : [...def.automationsYaml.matchAll(/^\s*-?\s*id:\s*"?([A-Za-z0-9_]+)"?/gm)].map((m) => m[1]);
  const store = new Map<string, string>();
  for (const id of [...ids, "sensor_reporter"]) store.set(`automation.${id}`, state);
  return store;
}

interface Env {
  clock: FakeClock;
  ha: FakeHa;
  capture: CaptureHandle;
  ws: FakeSocket;
  ctx: DriverContext;
  deps: DriverDeps;
}

function setup(def: ScenarioDefinition, opts: Partial<FakeHaOptions> = {}): Env {
  const clock = new FakeClock();
  const ha = new FakeHa(clock, { store: automationStore(def, "on"), ...opts }, def);
  const { capture, ws } = startCapture(def, clock);
  ha.ws = ws;
  return { clock, ha, capture, ws, ctx: { baseUrl: BASE_URL, token: TOKEN, capture }, deps: { fetch: ha.fetch, now: clock.now, sleep: clock.sleep } };
}

/** Run the schedule with the Capture already subscribed. */
async function runSubscribed(def: ScenarioDefinition, env: Env): Promise<RunScheduleResult> {
  handshake(env.ws);
  return runSchedule(def, env.ctx, env.deps);
}

/**
 * One Run as the orchestrator sequences it (modelled here; orchestrate.mjs is not imported):
 * turn every automation on, stop when that fails, else open the Capture and drive the schedule.
 */
async function runOnce(
  def: ScenarioDefinition,
  clock: FakeClock,
  ha: FakeHa,
): Promise<{ enable: EnableAutomationsResult; run: RunScheduleResult | null }> {
  const deps: DriverDeps = { fetch: ha.fetch, now: clock.now, sleep: clock.sleep };
  const enable = await enableAutomations({ baseUrl: BASE_URL, token: TOKEN }, deps);
  if (!enable.ok) return { enable, run: null };
  const { capture, ws } = startCapture(def, clock);
  ha.ws = ws;
  handshake(ws);
  const run = await runSchedule(def, { baseUrl: BASE_URL, token: TOKEN, capture }, deps);
  capture.stop();
  return { enable, run };
}

beforeEach(() => {
  sockets.length = 0;
});

// ---------------------------------------------------------------------------------------------

describe("Driver schedule (Requirements 6.15, 7.4, 7.6, 7.9)", () => {
  it("sends no stimulus before the subscription result", async () => {
    const def = loadOk("s2-single");
    const env = setup(def);
    const run = runSchedule(def, env.ctx, env.deps);
    await flush();
    env.ws.emit({ type: "auth_required", ha_version: "2026.1.0" });
    env.ws.emit({ type: "auth_ok", ha_version: "2026.1.0" });
    await flush();
    expect(env.ha.calls).toEqual([]);
    env.ws.emit({ id: 1, type: "result", success: true, result: null });
    const result = await run;
    expect(result.status).toBe("completed");
    expect(env.ha.stimulusCalls()).toHaveLength(def.json.schedule.stimuli.length);
  });

  it("sends nothing when the subscription fails", async () => {
    const def = loadOk("s2-single");
    const env = setup(def);
    const run = runSchedule(def, env.ctx, env.deps);
    env.ws.emit({ type: "auth_required", ha_version: "2026.1.0" });
    env.ws.emit({ type: "auth_invalid", message: "Invalid access token or password" });
    const result = await run;
    expect(result.status).toBe("failed");
    expect(result.reason).toBe("capture:auth_invalid");
    expect(env.ha.calls).toEqual([]);
  });

  it.each(p0Ids())("%s: calls go out at the schedule atMs values and the window ends at schedule.endMs", async (id) => {
    const def = loadOk(id);
    const env = setup(def);
    const result = await runSubscribed(def, env);
    const { stimuli, endMs } = def.json.schedule;

    expect(result.status).toBe("completed");
    const sent = env.ha.stimulusCalls();
    expect(sent.map((c) => c.atMs - START_MS)).toEqual(stimuli.map((s) => s.atMs));
    expect(sent.map((c) => c.path)).toEqual(stimuli.map((s) => `/api/services/${s.action.replace(".", "/")}`));
    expect(sent.map((c) => c.body)).toEqual(stimuli.map((s) => ({ entity_id: s.entityId })));
    expect(result.calls.map((c) => [c.scheduledAtMs, c.sentAtMs])).toEqual(stimuli.map((s) => [s.atMs, s.atMs]));
    expect(result.calls.every((c) => c.status === 200)).toBe(true);

    const off = env.ha.callsTo(TURN_OFF_PATH);
    expect(off).toHaveLength(1);
    expect((off[0] as FakeCall).atMs - START_MS).toBe(endMs);
    expect(result.windowEndMs).toBe(endMs);
    expect(result.safetyStop).toMatchObject({ reason: endMs <= SAFETY_TIMEOUT_MS ? "schedule_end" : "timeout_30s", offsetMs: endMs });
    expect(result.warnings).toEqual([]);

    // The token only travels in the Authorization header.
    expect(env.ha.calls.every((c) => c.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it(`warns when a stimulus is more than ${LATE_WARNING_MS} ms late, not at exactly ${LATE_WARNING_MS} ms`, async () => {
    const def = loadOk("s2-single");
    const second = def.json.schedule.stimuli[1];
    if (second === undefined) throw new Error("s2-single needs a second stimulus");

    const late = setup(def);
    late.clock.overshoot = [LATE_WARNING_MS + 1];
    const lateResult = await runSubscribed(def, late);
    expect(lateResult.status).toBe("completed");
    expect(lateResult.calls[1]?.sentAtMs).toBe(second.atMs + LATE_WARNING_MS + 1);
    expect(lateResult.warnings).toHaveLength(1);
    expect(lateResult.warnings[0]).toContain("stimulus 1");
    expect(lateResult.warnings[0]).toContain(`${LATE_WARNING_MS + 1} ms late`);

    sockets.length = 0;
    const onEdge = setup(def);
    onEdge.clock.overshoot = [LATE_WARNING_MS];
    const edgeResult = await runSubscribed(def, onEdge);
    expect(edgeResult.calls[1]?.sentAtMs).toBe(second.atMs + LATE_WARNING_MS);
    expect(edgeResult.warnings).toEqual([]);
  });

  it("a 500 response applies the Safety_Stop and fails the Run with the call and its status (7.7)", async () => {
    const def = loadOk("s2-single");
    const env = setup(def, { stimulusStatus: (i) => (i === 1 ? 500 : 200) });
    const result = await runSubscribed(def, env);
    const second = def.json.schedule.stimuli[1];

    expect(result.status).toBe("failed");
    expect(result.reason).toBe("driver:500");
    expect(result.failedCall).toMatchObject({ status: 500, scheduledAtMs: second?.atMs, entityId: second?.entityId });
    expect(result.safetyStop?.reason).toBe("error");
    expect(env.ha.stimulusCalls()).toHaveLength(2);
    expect(env.ha.callsTo(TURN_OFF_PATH)).toHaveLength(1);
    expect(env.capture.status().status).toBe("completed");
  });
});

describe("Safety_Stop (Requirements 8.1 to 8.4)", () => {
  it("automation.turn_off uses entity_id all and lists the automations HA reports", async () => {
    const def = loadOk("s1");
    const clock = new FakeClock();
    const store = automationStore(def, "on");
    const ha = new FakeHa(clock, { store }, def);
    const result = await safetyStop({ baseUrl: BASE_URL, token: TOKEN }, "schedule_end", {
      fetch: ha.fetch,
      now: clock.now,
      sleep: clock.sleep,
    });
    const off = ha.callsTo(TURN_OFF_PATH);
    expect(off).toHaveLength(1);
    expect(off[0]?.method).toBe("POST");
    expect(off[0]?.body).toEqual({ entity_id: "all" });
    expect(result.ok).toBe(true);
    expect(result.record.automations).toEqual([...store.keys()].sort());
    expect([...store.values()].every((s) => s === "off")).toBe(true);
  });

  it("fires once per Run with the first condition's reason", async () => {
    const clock = new FakeClock();
    const ha = new FakeHa(clock, { store: automationStore(null, "on") });
    const ctx: DriverContext = { baseUrl: BASE_URL, token: TOKEN };
    const deps: DriverDeps = { fetch: ha.fetch, now: clock.now, sleep: clock.sleep };
    const [a, b] = await Promise.all([safetyStop(ctx, "timeout_30s", deps), safetyStop(ctx, "flips_20", deps)]);
    const c = await safetyStop(ctx, "error", deps);
    expect(a.record.reason).toBe("timeout_30s");
    expect(b.record.reason).toBe("timeout_30s");
    expect(c.record.reason).toBe("timeout_30s");
    expect(ha.callsTo(TURN_OFF_PATH)).toHaveLength(1);
  });

  it(`the ${FLIP_LIMIT}-Flip limit stops the Run early and a later stop keeps flips_20`, async () => {
    const def = loadOk("s2-single");
    const light = lightOf(def);
    const env = setup(def);
    const defaultStimulus = env.ha.onStimulus;
    env.ha.onStimulus = (i, entityId, oldState, newState, contextId) => {
      defaultStimulus(i, entityId, oldState, newState, contextId);
      if (i !== 0) return;
      for (let n = 0; n < FLIP_LIMIT; n++) {
        const [from, to] = n % 2 === 0 ? ["off", "on"] : ["on", "off"];
        env.ws.emit(stateChanged(light, from as string, to as string, env.clock.iso(n + 1), { id: `flip${n}`, parent_id: "01JAUTORUN" }));
      }
    };
    const result = await runSubscribed(def, env);
    expect(result.status).toBe("completed");
    expect(result.safetyStop?.reason).toBe("flips_20");
    expect(result.flipsSeen).toBe(FLIP_LIMIT);
    expect(env.ha.stimulusCalls()).toHaveLength(1);

    const again = await safetyStop(env.ctx, "schedule_end", env.deps);
    expect(again.record.reason).toBe("flips_20");
    expect(env.ha.callsTo(TURN_OFF_PATH)).toHaveLength(1);
  });
});

describe("Capture (Requirements 9.1, 9.4, 9.5, 9.6)", () => {
  it("T0 is the time_fired of the first event whose context matches the first service call", async () => {
    const def = loadOk("s1");
    const clock = new FakeClock();
    const { capture, ws } = startCapture(def, clock);
    handshake(ws);
    const motion = def.json.helpers.find((h) => h.role === "motion")?.entityId ?? "";
    const lux = def.json.helpers.find((h) => h.role === "lux")?.entityId ?? "";

    const earlier = clock.iso();
    ws.emit(stateChanged(lux, "10", "11", earlier, { id: "01JREPORTER", parent_id: "01JREPORTERRUN" }));
    capture.setFirstContext("01JSTIMULUS");
    expect(capture.t0HaIso()).toBeNull();

    const t0 = clock.iso(40);
    ws.emit(stateChanged(motion, "off", "on", t0, { id: "01JSTIMULUS", parent_id: null }, { contextOnNewStateOnly: true }));
    expect(capture.t0HaIso()).toBe(t0);
    expect(capture.snapshot().t0HaIso).toBe(t0);
    expect(capture.snapshot().entries.map((e) => e.haEventIso)).toEqual([earlier, t0]);
  });

  it("finds T0 among events that arrived before the context id was known", async () => {
    const def = loadOk("s2-single");
    const clock = new FakeClock();
    const { capture, ws } = startCapture(def, clock);
    handshake(ws);
    const t0 = clock.iso(5);
    ws.emit(stateChanged("input_boolean.living_motion", "off", "on", t0, { id: "01JFIRST", parent_id: null }));
    expect(capture.t0HaIso()).toBeNull();
    capture.setFirstContext("01JFIRST");
    expect(capture.t0HaIso()).toBe(t0);
  });

  it("a driven Run fixes T0 from the first call's returned context", async () => {
    const def = loadOk("s2-single");
    const env = setup(def);
    const result = await runSubscribed(def, env);
    const firstCtx = result.calls[0]?.contextId;
    expect(firstCtx).toBeDefined();
    const entry = env.capture
      .snapshot()
      .entries.find((e) => (e.event as { event: { context: { id: string } } }).event.context.id === firstCtx);
    expect(env.capture.t0HaIso()).toBe(entry?.haEventIso);
  });

  it("keeps no auth message or token in the Raw_Capture", async () => {
    const def = loadOk("s2-single");
    const clock = new FakeClock();
    const { capture, ws } = startCapture(def, clock);
    handshake(ws);
    ws.emit(stateChanged("input_boolean.living_motion", "off", "on", clock.iso(), { id: "01JA", parent_id: null }));
    ws.emit({ type: "auth_ok", ha_version: "2026.1.0" });
    ws.emit({ id: 2, type: "event", event: { event_type: "state_changed", time_fired: clock.iso(), data: {} } });
    ws.emit({ id: 1, type: "event", event: { event_type: "call_service", time_fired: clock.iso(), data: {} } });

    // The token went out once, in the auth message only.
    expect(ws.sent[0]).toEqual({ type: "auth", access_token: TOKEN });
    expect(ws.sent.slice(1).some((m) => JSON.stringify(m).includes(TOKEN))).toBe(false);

    const snap = capture.snapshot();
    expect(snap.entries).toHaveLength(1);
    expect(snap.entries.every((e) => (e.event as { type: string }).type === "event")).toBe(true);
    const text = JSON.stringify(snap);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toMatch(/auth_required|auth_ok|auth_invalid|"auth"|access_token/);
  });

  it("a close before the Observation_Window end fails the Capture with the close time", async () => {
    const def = loadOk("s2-single");
    const clock = new FakeClock();
    const { capture, ws } = startCapture(def, clock);
    handshake(ws);
    ws.emit(stateChanged("input_boolean.living_motion", "off", "on", clock.iso(), { id: "01JT0", parent_id: null }));
    capture.setFirstContext("01JT0");
    clock.t += def.json.schedule.endMs - 1;
    const closedAt = clock.iso();
    ws.serverClose();
    const status = capture.status();
    expect(status.status).toBe("failed");
    expect(status.closedAtIso).toBe(closedAt);
    expect(status.reason).toContain(closedAt);
    expect(status.reason).toContain("before the Observation_Window end");
  });

  it("a close after the window has ended does not fail", async () => {
    const def = loadOk("s2-single");
    const clock = new FakeClock();
    const { capture, ws } = startCapture(def, clock);
    handshake(ws);
    capture.endWindow();
    ws.serverClose();
    expect(capture.status().status).toBe("completed");
  });
});

describe("HA_Traces (Requirement 10.2)", () => {
  const id = "s2_motion_light";
  const socket = (runs: number) => ({
    send: async (msg: Record<string, unknown>): Promise<unknown> => {
      if (msg.type === "trace/list") {
        return Array.from({ length: runs }, (_, i) => ({
          item_id: id,
          run_id: `run${i}`,
          timestamp: { start: new Date(START_MS + i * 1000).toISOString() },
        }));
      }
      return { run_id: msg.run_id, trace: {} };
    },
  });

  it("warns naming the automation, the trace count and the automation_triggered count", async () => {
    const r = await fetchTraces(socket(1), [id], { triggeredCounts: { [id]: 3 }, token: TOKEN });
    expect(r.traces).toHaveLength(1);
    expect(r.counts[id]).toEqual({ traces: 1, triggered: 3 });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain(`"${id}"`);
    expect(r.warnings[0]).toContain("1 HA_Traces");
    expect(r.warnings[0]).toContain("3 automation_triggered");
  });

  it("does not warn when the counts match", async () => {
    const r = await fetchTraces(socket(2), [id], { triggeredCounts: { [id]: 2 }, token: TOKEN });
    expect(r.warnings).toEqual([]);
  });
});

describe("enableAutomations (Requirements 8.6 to 8.8)", () => {
  it("automations left off by a Safety_Stop are on before the first stimulus", async () => {
    const def = loadOk("s1");
    const clock = new FakeClock();
    const store = automationStore(def, "off");
    const ha = new FakeHa(clock, { store }, def);
    const { enable, run } = await runOnce(def, clock, ha);

    expect(enable.ok).toBe(true);
    expect(enable.record).toEqual({ status: 200, allOn: true, entities: [...store.keys()].sort() });
    const onIdx = ha.calls.findIndex((c) => c.path === TURN_ON_PATH);
    const firstStimulusIdx = ha.calls.findIndex((c) => c.path.startsWith(STIMULUS_PREFIX));
    expect(onIdx).toBeGreaterThanOrEqual(0);
    expect(onIdx).toBeLessThan(firstStimulusIdx);
    expect(ha.calls[onIdx]?.body).toEqual({ entity_id: "all" });
    expect(Object.values(ha.calls[firstStimulusIdx]?.automations ?? {}).every((s) => s === "on")).toBe(true);
    expect(run?.status).toBe("completed");
  });

  it("Run 2 turns everything on again after Run 1's Safety_Stop turned it off", async () => {
    const def = loadOk("s2-single");
    // One store shared by both fakes: HA keeps the `off` state the Safety_Stop left.
    const store = automationStore(def, "off");

    const clock1 = new FakeClock();
    const ha1 = new FakeHa(clock1, { store }, def);
    const run1 = await runOnce(def, clock1, ha1);
    expect(run1.run?.safetyStop?.reason).toBe("schedule_end");
    expect(ha1.callsTo(TURN_OFF_PATH)[0]?.body).toEqual({ entity_id: "all" });
    expect([...store.values()].every((s) => s === "off")).toBe(true);

    const clock2 = new FakeClock();
    const ha2 = new FakeHa(clock2, { store }, def);
    const run2 = await runOnce(def, clock2, ha2);
    expect(run2.enable.ok).toBe(true);
    const onIdx = ha2.calls.findIndex((c) => c.path === TURN_ON_PATH);
    const firstStimulusIdx = ha2.calls.findIndex((c) => c.path.startsWith(STIMULUS_PREFIX));
    expect(onIdx).toBeGreaterThanOrEqual(0);
    expect(onIdx).toBeLessThan(firstStimulusIdx);
    expect(ha2.calls[onIdx]?.body).toEqual({ entity_id: "all" });
    expect(Object.values(ha2.calls[firstStimulusIdx]?.automations ?? {}).every((s) => s === "on")).toBe(true);
    expect(run2.run?.status).toBe("completed");
  });

  const def = loadOk("s1");
  const allEntities = [...automationStore(def, "off").keys()].sort();
  const stuck = allEntities[0] as string;
  it.each([
    { name: "one automation stays off", opts: { stuckOff: [stuck] }, store: () => automationStore(def, "off"), entities: [stuck], detail: stuck },
    { name: "no automation.* entity", opts: {}, store: () => new Map<string, string>(), entities: [], detail: "no automation.* entity" },
    { name: "turn_on returns 500", opts: { turnOnStatus: 500 }, store: () => automationStore(def, "off"), entities: allEntities, detail: "HTTP 500" },
  ])("$name gives automations_not_on and no stimulus call", async ({ opts, store, entities, detail }) => {
    const clock = new FakeClock();
    const ha = new FakeHa(clock, { store: store(), ...opts }, def);
    const { enable, run } = await runOnce(def, clock, ha);
    expect(enable.ok).toBe(false);
    if (enable.ok) return;
    expect(enable.reason).toBe("automations_not_on");
    expect(enable.record.allOn).toBe(false);
    expect(enable.entities).toEqual(entities);
    expect(enable.detail).toContain(detail);
    expect(run).toBeNull();
    expect(ha.stimulusCalls()).toEqual([]);
  });
});
