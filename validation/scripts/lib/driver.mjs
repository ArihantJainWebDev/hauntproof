// scripts/lib/driver.mjs
// HA_Side Driver (Requirements 6.15, 7.1 to 7.9, 8.1 to 8.4, 8.6 to 8.8).
//
// Applies the Stimulus_Schedule of a Scenario_Definition to the HA_Instance through
// `POST /api/services/<domain>/<service>` only (there is no `POST /api/states` anywhere in the
// harness), applies the Safety_Stop once, and turns every automation on before a Run.
//
// Times: stimulus offsets and the window end come only from `def.json.schedule` (through
// `toServiceCalls`, Requirement 6.15). The only fixed numbers are the Safety_Stop limits of
// Requirement 8 (30 s here, 20 Flips in capture.mjs, signalled through `capture.flipLimit`)
// and the 250 ms lateness threshold of Requirement 7.8.
//
// Clock: the Driver measures every offset on the local clock from the local send time of the
// first stimulus (Requirement 7.5). That is the Driver's view of T0; the Capture fixes the
// HA-side T0 from the context id the first call returns (Requirement 9.6).
//
// `fetch`, `now` and `sleep` are injectable. The HA_Token travels only in the Authorization
// header; it is never put in a returned reason, warning or record, and every warning passes
// through `redact`. Expected failures are returned as values.

import { setTimeout as sleepTimer } from "node:timers/promises";
import { toServiceCalls } from "../../src/commandMapping.mjs";
import { redact } from "../../src/secrets.mjs";

/**
 * Safety_Stop timeout after T0: 30 s (Requirement 8.1). Written as seconds × 1000 so the fixed
 * safety limit is not mistaken for S1's `schedule.endMs`, which happens to be the same length.
 */
export const SAFETY_TIMEOUT_MS = 30 * 1000;

/** The read-only state list (GET only; the harness never writes states, Requirement 7.3). */
const STATES_PATH = "/api/states";

/** A stimulus sent later than this after its scheduled offset records a warning (Requirement 7.8). */
export const LATE_WARNING_MS = 250;

/** The loopback REST endpoint of the HA_Instance (Requirement 2.5). */
export const DEFAULT_BASE_URL = "http://127.0.0.1:8123";

/** @typedef {import("../../src/runRecord.mjs").CallLogEntry} CallLogEntry */
/** @typedef {import("../../src/runRecord.mjs").SafetyStopRecord} SafetyStopRecord */
/** @typedef {SafetyStopRecord["reason"]} SafetyStopReason */
/** @typedef {{ status: number, allOn: boolean, entities: string[] }} AutomationsOnRecord */
/**
 * @typedef {{ status: number, json: () => Promise<unknown> }} DriverResponse
 * @typedef {(url: string, init: { method: string, headers: Record<string, string>, body?: string }) => Promise<DriverResponse>} DriverFetch
 * @typedef {{ fetch?: DriverFetch, now?: () => number, sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown> }} DriverDeps
 * @typedef {{ baseUrl?: string, token: string, capture?: import("./capture.mjs").CaptureHandle }} DriverContext
 */
/**
 * @typedef {{ ok: boolean, status: number | null, record: SafetyStopRecord, warnings: string[] }} SafetyStopResult
 */

/**
 * Per-Run Driver state, keyed by the `ctx` object so the Safety_Stop runs once per Run.
 * @type {WeakMap<object, { originLocalMs: number | null, stop: Promise<SafetyStopResult> | null }>}
 */
const runState = new WeakMap();

/** @param {DriverContext} ctx */
function stateOf(ctx) {
  let s = runState.get(ctx);
  if (s === undefined) {
    s = { originLocalMs: null, stop: null };
    runState.set(ctx, s);
  }
  return s;
}

/** @param {DriverDeps | undefined} deps */
function resolveDeps(deps = {}) {
  return {
    fetch: deps.fetch ?? /** @type {DriverFetch} */ (/** @type {unknown} */ (globalThis.fetch)),
    now: deps.now ?? (() => Date.now()),
    sleep:
      deps.sleep ??
      ((/** @type {number} */ ms, /** @type {AbortSignal | undefined} */ signal) =>
        sleepTimer(ms, undefined, { signal }).catch(() => undefined)),
  };
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Code-unit order, independent of locale. @param {string} a @param {string} b */
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {number} status */
const is2xx = (status) => status >= 200 && status < 300;

/**
 * One authenticated REST request. A connection failure is a value (`status: null`); the
 * caught error is not quoted, so no URL, header or token can reach a message.
 * @param {DriverContext} ctx
 * @param {ReturnType<typeof resolveDeps>} d
 * @param {"GET" | "POST"} method
 * @param {string} path
 * @param {unknown} [body]
 * @returns {Promise<{ status: number | null, body: unknown }>}
 */
async function request(ctx, d, method, path, body) {
  const base = (ctx.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  /** @type {Record<string, string>} */
  const headers = { Authorization: `Bearer ${ctx.token}` };
  /** @type {{ method: string, headers: Record<string, string>, body?: string }} */
  const init = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  /** @type {DriverResponse} */
  let res;
  try {
    res = await d.fetch(`${base}${path}`, init);
  } catch {
    return { status: null, body: undefined };
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = await res.json();
  } catch {
    parsed = undefined;
  }
  return { status: res.status, body: parsed };
}

/**
 * `automation.*` entities from a `GET /api/states` body, sorted, with their states.
 * @param {unknown} body
 * @returns {{ entityId: string, state: unknown }[]}
 */
function automationStates(body) {
  if (!Array.isArray(body)) return [];
  return body
    .filter(isRecord)
    .filter((s) => typeof s.entity_id === "string" && s.entity_id.startsWith("automation."))
    .map((s) => ({ entityId: /** @type {string} */ (s.entity_id), state: s.state }))
    .sort((a, b) => byCodeUnit(a.entityId, b.entityId));
}

/**
 * The context id of a service-call response (a list of changed states): the entry for the
 * called entity first, otherwise the first entry that carries a `context.id`.
 * @param {unknown} body
 * @param {string} entityId
 * @returns {string | undefined}
 */
function contextIdOf(body, entityId) {
  if (!Array.isArray(body)) return undefined;
  const states = body.filter(isRecord);
  const idOf = (/** @type {Record<string, unknown>} */ s) =>
    isRecord(s.context) && typeof s.context.id === "string" && s.context.id !== "" ? s.context.id : undefined;
  const own = states.find((s) => s.entity_id === entityId && idOf(s) !== undefined);
  if (own !== undefined) return idOf(own);
  const any = states.find((s) => idOf(s) !== undefined);
  return any === undefined ? undefined : idOf(any);
}

/**
 * Apply the Safety_Stop (Requirements 8.1 to 8.4): `POST /api/services/automation/turn_off`
 * with `{ entity_id: "all" }` (every Scenario automation and the Sensor_Reporter), then
 * `GET /api/states` for the `automation.*` entities HA reports. Runs once per `ctx`: the first
 * call's reason and offset are recorded, and every later call returns that same result.
 * The offset is measured on the local clock from the first stimulus send (0 when no stimulus
 * was sent).
 * @param {DriverContext} ctx
 * @param {SafetyStopReason} reason
 * @param {DriverDeps} [deps]
 * @returns {Promise<SafetyStopResult>}
 */
export function safetyStop(ctx, reason, deps) {
  const s = stateOf(ctx);
  if (s.stop !== null) return s.stop;
  const d = resolveDeps(deps);
  const offsetMs = s.originLocalMs === null ? 0 : Math.max(0, d.now() - s.originLocalMs);
  s.stop = (async () => {
    /** @type {string[]} */
    const warnings = [];
    const off = await request(ctx, d, "POST", "/api/services/automation/turn_off", { entity_id: "all" });
    if (off.status === null) warnings.push("safety_stop: automation.turn_off failed to connect");
    else if (!is2xx(off.status)) warnings.push(`safety_stop: automation.turn_off returned HTTP ${off.status}`);
    const states = await request(ctx, d, "GET", STATES_PATH);
    if (!statesOk(states.status)) {
      warnings.push(`safety_stop: GET ${STATES_PATH} returned ${states.status === null ? "no connection" : `HTTP ${states.status}`}`);
    }
    const automations = automationStates(states.body).map((a) => a.entityId);
    return {
      ok: off.status !== null && is2xx(off.status),
      status: off.status,
      record: { reason, offsetMs, automations },
      warnings: warnings.map((w) => redact(w, ctx.token)),
    };
  })();
  return s.stop;
}

/**
 * Turn every automation on and confirm it before the Capture subscribes (Requirements 8.6 to
 * 8.8): `POST /api/services/automation/turn_on` with `{ entity_id: "all" }`, then
 * `GET /api/states`. `ok` only when the call is 2xx, at least one `automation.*` entity exists
 * and every one is `on`. Otherwise `automations_not_on` with the entities concerned (those not
 * `on`; every automation when the call itself failed). `record` is `ha.json` `automationsOn`;
 * its `status` is 0 when the call failed to connect.
 * @param {DriverContext} ctx
 * @param {DriverDeps} [deps]
 * @returns {Promise<{ ok: true, record: AutomationsOnRecord }
 *   | { ok: false, reason: "automations_not_on", record: AutomationsOnRecord, entities: string[], detail: string }>}
 */
export async function enableAutomations(ctx, deps) {
  const d = resolveDeps(deps);
  const on = await request(ctx, d, "POST", "/api/services/automation/turn_on", { entity_id: "all" });
  const states = await request(ctx, d, "GET", STATES_PATH);
  const autos = statesOk(states.status) ? automationStates(states.body) : [];
  const entities = autos.map((a) => a.entityId);
  const notOn = autos.filter((a) => a.state !== "on").map((a) => a.entityId);
  const callOk = on.status !== null && is2xx(on.status);
  const allOn = callOk && autos.length > 0 && notOn.length === 0;
  /** @type {AutomationsOnRecord} */
  const record = { status: on.status ?? 0, allOn, entities };
  if (allOn) return { ok: true, record };
  /** @type {string} */
  let detail;
  if (!callOk) {
    detail = on.status === null ? "automation.turn_on failed to connect" : `automation.turn_on returned HTTP ${on.status}`;
  } else if (!statesOk(states.status)) {
    detail = `GET ${STATES_PATH} returned ${states.status === null ? "no connection" : `HTTP ${states.status}`}`;
  } else if (autos.length === 0) {
    detail = "no automation.* entity";
  } else {
    detail = `not on: ${notOn.join(", ")}`;
  }
  return {
    ok: false,
    reason: "automations_not_on",
    record,
    entities: callOk ? notOn : entities,
    detail: redact(detail, ctx.token),
  };
}

/** @param {number | null} status */
const statesOk = (status) => status !== null && is2xx(status);

/**
 * Issue `def.json.schedule.stimuli` and observe until `schedule.endMs` (Requirements 6.15,
 * 7.1 to 7.9, 8.1 to 8.3).
 *
 * Waits for `ctx.capture.subscribed`; sends the first stimulus at once and each later one at
 * its `atMs` after the local send time of the first; passes the first response's context id to
 * the Capture; logs every call; warns when a stimulus is more than LATE_WARNING_MS late. A
 * non-2xx or connection failure applies the Safety_Stop (`error`) and returns `failed` with the
 * call and its status. Otherwise it waits until the first of `schedule.endMs` (`schedule_end`),
 * SAFETY_TIMEOUT_MS (`timeout_30s`) or the Capture's Flip-limit signal (`flips_20`), ends the
 * Capture window and applies the Safety_Stop with that reason. A failed Safety_Stop call fails
 * the Run (`safety_stop:<status>`). The Capture is not closed here; the caller stops it.
 *
 * @param {import("../../src/scenario.mjs").ScenarioDefinition} def
 * @param {DriverContext} ctx
 * @param {DriverDeps} [deps]
 */
export async function runSchedule(def, ctx, deps) {
  const d = resolveDeps(deps);
  const s = stateOf(ctx);
  /** @type {CallLogEntry[]} */
  const calls = [];
  /** @type {string[]} */
  const warnings = [];
  const warn = (/** @type {string} */ text) => warnings.push(redact(text, ctx.token));
  const capture = ctx.capture;

  /**
   * @param {string} reason
   * @param {{ failedCall?: CallLogEntry | null, safety?: SafetyStopResult | null }} [extra]
   */
  const failed = (reason, extra = {}) => ({
    status: /** @type {const} */ ("failed"),
    reason: redact(reason, ctx.token),
    calls,
    warnings: [...warnings, ...(extra.safety?.warnings ?? [])],
    failedCall: extra.failedCall ?? null,
    safetyStop: extra.safety?.record ?? null,
    windowEndMs: extra.safety?.record.offsetMs ?? null,
    flipsSeen: capture?.flipsSeen() ?? 0,
  });

  const mapped = toServiceCalls(def);
  if (!mapped.ok) return failed(`mapping:${mapped.error.code}`);
  const { calls: serviceCalls, endMs } = mapped;
  if (serviceCalls.length === 0) return failed("driver:no_stimuli");
  if (capture === undefined) return failed("driver:no_capture");

  const sub = await capture.subscribed;
  if (!sub.ok) return failed(`capture:${sub.reason}`);

  let flipHit = false;
  const flipSignal = capture.flipLimit.then(() => {
    flipHit = true;
  });

  // The window ends at whichever fixed limit comes first; a tie is the normal schedule end.
  const deadlineMs = Math.min(endMs, SAFETY_TIMEOUT_MS);
  /** @type {SafetyStopReason} */
  const deadlineReason = endMs <= SAFETY_TIMEOUT_MS ? "schedule_end" : "timeout_30s";

  /**
   * Sleep until `origin + offsetMs` on the local clock, or until the Flip-limit signal.
   * @param {number} origin
   * @param {number} offsetMs
   */
  const waitUntil = async (origin, offsetMs) => {
    const remaining = origin + offsetMs - d.now();
    if (flipHit || remaining <= 0) return;
    const ac = new AbortController();
    await Promise.race([d.sleep(remaining, ac.signal), flipSignal]);
    ac.abort();
  };

  /** @type {SafetyStopReason | null} */
  let earlyReason = null;
  for (let i = 0; i < serviceCalls.length; i++) {
    const call = /** @type {import("../../src/commandMapping.mjs").ServiceCall} */ (serviceCalls[i]);
    if (s.originLocalMs !== null) {
      const origin = s.originLocalMs;
      if (call.atMs >= deadlineMs) {
        earlyReason = null;
        break;
      }
      await waitUntil(origin, call.atMs);
      if (flipHit) {
        earlyReason = "flips_20";
        break;
      }
    }
    const sentLocalMs = d.now();
    if (s.originLocalMs === null) s.originLocalMs = sentLocalMs;
    const sentAtMs = sentLocalMs - s.originLocalMs;
    const res = await request(ctx, d, "POST", call.path, call.body);
    /** @type {CallLogEntry} */
    const entry = {
      scheduledAtMs: call.atMs,
      sentAtMs,
      localSendIso: new Date(sentLocalMs).toISOString(),
      path: call.path,
      entityId: call.entityId,
      status: res.status ?? 0,
    };
    const contextId = contextIdOf(res.body, call.entityId);
    if (contextId !== undefined) entry.contextId = contextId;
    calls.push(entry);
    if (sentAtMs - call.atMs > LATE_WARNING_MS) {
      warn(
        `driver: stimulus ${i} (${call.path} ${call.entityId}) sent ${sentAtMs - call.atMs} ms late (scheduled ${call.atMs} ms, sent ${sentAtMs} ms)`,
      );
    }
    if (res.status === null || !is2xx(res.status)) {
      const safety = await safetyStop(ctx, "error", deps);
      capture.endWindow();
      const what = res.status === null ? "connection_failed" : String(res.status);
      return failed(`driver:${what}`, { failedCall: entry, safety });
    }
    if (i === 0) {
      if (contextId === undefined) warn(`driver: first service call ${call.path} returned no context id`);
      else capture.setFirstContext(contextId);
    }
  }

  const origin = /** @type {number} */ (s.originLocalMs);
  if (earlyReason === null) {
    await waitUntil(origin, deadlineMs);
    if (flipHit && d.now() - origin < deadlineMs) earlyReason = "flips_20";
  }
  /** @type {SafetyStopReason} */
  const reason = earlyReason ?? deadlineReason;
  capture.endWindow();
  const safety = await safetyStop(ctx, reason, deps);
  const windowEndMs = safety.record.reason === "schedule_end" ? endMs : Math.min(safety.record.offsetMs, endMs);
  if (!safety.ok) {
    return { ...failed(`safety_stop:${safety.status ?? "connection_failed"}`, { safety }), windowEndMs };
  }
  return {
    status: /** @type {const} */ ("completed"),
    reason: null,
    calls,
    warnings: [...warnings, ...safety.warnings],
    failedCall: null,
    safetyStop: safety.record,
    windowEndMs,
    flipsSeen: capture.flipsSeen(),
  };
}
