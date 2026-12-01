// scripts/lib/capture.mjs
// HA_Side Capture over the HA WebSocket API (Requirements 8.2, 9.1 to 9.6).
//
// Authenticates, subscribes to `state_changed`, and appends every event of that
// subscription to the Raw_Capture with HA's `time_fired` and the local receipt time.
// The `auth_required` / `auth` / `auth_ok` / `auth_invalid` messages are never stored:
// the buffer only takes `event` messages of the subscription, which HA sends after
// `auth_ok` and the subscription `result`.
// T0 is the `time_fired` of the first event whose `context.id` matches the context the
// first Driver service call returned. Light Flips since T0 are counted and the Driver is
// signalled at FLIP_LIMIT (the Safety_Stop of Requirement 8.2).
// The window length is read from `def.json.schedule.endMs`; this module has no window
// constant of its own. The HA_Token comes from the caller, is sent only inside the
// `auth` message, and never appears in the capture, a reason string or a log line.
// `WebSocket` and the clock `now` are injectable so tests use fakes.

import { redact } from "../../src/secrets.mjs";

/** Safety_Stop Flip limit (Requirement 8.2). */
export const FLIP_LIMIT = 20;

/** The loopback WebSocket endpoint of the HA_Instance (Requirement 2.5). */
export const DEFAULT_WS_URL = "ws://127.0.0.1:8123/api/websocket";

/** Message id of the `subscribe_events` request. */
const SUBSCRIBE_ID = 1;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isRecord(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Text of a socket message: string, Buffer, ArrayBuffer or typed array.
 * @param {unknown} data
 * @returns {string | null}
 */
function messageText(data) {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return null;
}

/**
 * The event context of a `state_changed` event object (event.context, else new_state.context).
 * @param {Record<string, unknown>} ev
 * @returns {{ id: string | null, parentId: string | null }}
 */
function contextOf(ev) {
  const data = isRecord(ev.data) ? ev.data : {};
  const ns = isRecord(data.new_state) ? data.new_state : {};
  const ctx = isRecord(ev.context) ? ev.context : isRecord(ns.context) ? ns.context : null;
  return {
    id: ctx !== null && typeof ctx.id === "string" ? ctx.id : null,
    parentId: ctx !== null && typeof ctx.parent_id === "string" ? ctx.parent_id : null,
  };
}

/**
 * Is this event a light Flip: a state change of the `light` Helper caused by an
 * automation run (non-null `context.parent_id`)? Same rule as `haFlips` in normalise.ts.
 * @param {Record<string, unknown>} ev
 * @param {string | undefined} light
 */
function isLightFlip(ev, light) {
  if (light === undefined) return false;
  const data = isRecord(ev.data) ? ev.data : {};
  const ns = isRecord(data.new_state) ? data.new_state : null;
  const os = isRecord(data.old_state) ? data.old_state : null;
  const entityId = typeof data.entity_id === "string" ? data.entity_id : ns?.entity_id;
  if (entityId !== light || ns === null || os === null) return false;
  if (typeof ns.state !== "string" || typeof os.state !== "string" || ns.state === os.state) return false;
  return contextOf(ev).parentId !== null;
}

/**
 * Open the Capture. Returns at once; await `subscribed` before the first stimulus.
 *
 * @param {import("../../src/scenario.mjs").ScenarioDefinition} def
 * @param {{ token: string, url?: string, onFlipLimit?: (flips: number) => void }} opts
 * @param {{ WebSocket?: new (url: string) => any, now?: () => number }} [deps]
 */
export function openCapture(def, opts, deps = {}) {
  const WS = deps.WebSocket ?? globalThis.WebSocket;
  const now = deps.now ?? (() => Date.now());
  const token = opts.token;
  const url = opts.url ?? DEFAULT_WS_URL;
  const endMs = def.json.schedule.endMs;
  const light = def.json.helpers.find((h) => h.role === "light" && h.domain === "input_boolean")?.entityId;
  const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();

  /** @type {Array<{ event: unknown, haEventIso: string, localReceiptIso: string }>} */
  const entries = [];
  /** Parsed view of each entry, same index as `entries`. */
  /** @type {Array<{ ev: Record<string, unknown>, haMs: number, localMs: number }>} */
  const parsed = [];

  let subscribedAtIso = "";
  let isSubscribed = false;
  /** @type {string | null} */
  let firstContextId = null;
  /** @type {string | null} */
  let t0HaIso = null;
  let t0HaMs = NaN;
  /** Local receipt time of the T0 event; the window ends `endMs` after it. */
  let t0LocalMs = NaN;
  let flips = 0;
  let flipSignalled = false;
  let windowEnded = false;
  let closed = false;
  /** @type {string | null} */
  let closedAtIso = null;
  /** @type {{ status: "completed" | "failed", reason: string | null }} */
  let state = { status: "completed", reason: null };

  /** @type {(v: { ok: true, subscribedAtIso: string } | { ok: false, reason: string }) => void} */
  let resolveSubscribed = () => {};
  /** @type {Promise<{ ok: true, subscribedAtIso: string } | { ok: false, reason: string }>} */
  const subscribed = new Promise((r) => {
    resolveSubscribed = r;
  });
  let subscribedSettled = false;
  /** @param {{ ok: true, subscribedAtIso: string } | { ok: false, reason: string }} v */
  const settleSubscribed = (v) => {
    if (subscribedSettled) return;
    subscribedSettled = true;
    resolveSubscribed(v);
  };

  /** @type {(flips: number) => void} */
  let resolveFlipLimit = () => {};
  /** @type {Promise<number>} resolves with the Flip count when FLIP_LIMIT is reached */
  const flipLimit = new Promise((r) => {
    resolveFlipLimit = r;
  });

  /** @param {string} reason */
  const fail = (reason) => {
    if (state.status === "failed") return;
    state = { status: "failed", reason: redact(reason, token) };
  };

  const checkFlipLimit = () => {
    if (flipSignalled || flips < FLIP_LIMIT) return;
    flipSignalled = true;
    resolveFlipLimit(flips);
    if (opts.onFlipLimit !== undefined) opts.onFlipLimit(flips);
  };

  /** Find T0 among the buffered entries once the first Driver context is known. */
  const resolveT0 = () => {
    if (t0HaIso !== null || firstContextId === null) return;
    const i = parsed.findIndex((p) => contextOf(p.ev).id === firstContextId);
    if (i === -1) return;
    const p = /** @type {{ ev: Record<string, unknown>, haMs: number, localMs: number }} */ (parsed[i]);
    t0HaIso = /** @type {{ haEventIso: string }} */ (entries[i]).haEventIso;
    t0HaMs = p.haMs;
    t0LocalMs = p.localMs;
    for (const q of parsed) if (q.haMs >= t0HaMs && isLightFlip(q.ev, light)) flips++;
    checkFlipLimit();
  };

  /** @param {unknown} msg */
  const onEventMessage = (msg) => {
    if (!isRecord(msg) || msg.id !== SUBSCRIBE_ID || !isRecord(msg.event)) return;
    const ev = msg.event;
    if (ev.event_type !== "state_changed") return;
    const localMs = now();
    const haEventIso = typeof ev.time_fired === "string" ? ev.time_fired : "";
    const haMs = Date.parse(haEventIso);
    entries.push({ event: msg, haEventIso, localReceiptIso: iso(localMs) });
    parsed.push({ ev, haMs, localMs });
    if (t0HaIso === null) {
      resolveT0();
    } else if (haMs >= t0HaMs && isLightFlip(ev, light)) {
      flips++;
      checkFlipLimit();
    }
  };

  /** @type {any} */
  let ws;
  /** @param {unknown} msg */
  const send = (msg) => {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      fail("websocket_send_failed");
    }
  };

  /** @param {unknown} msg */
  const onMessage = (msg) => {
    if (!isRecord(msg)) return;
    switch (msg.type) {
      case "auth_required":
        send({ type: "auth", access_token: token });
        return;
      case "auth_ok":
        send({ id: SUBSCRIBE_ID, type: "subscribe_events", event_type: "state_changed" });
        return;
      case "auth_invalid":
        fail("auth_invalid");
        settleSubscribed({ ok: false, reason: "auth_invalid" });
        return;
      case "result":
        if (msg.id !== SUBSCRIBE_ID || isSubscribed) return;
        if (msg.success === true) {
          isSubscribed = true;
          subscribedAtIso = iso(now());
          settleSubscribed({ ok: true, subscribedAtIso });
        } else {
          fail("subscribe_failed");
          settleSubscribed({ ok: false, reason: "subscribe_failed" });
        }
        return;
      case "event":
        if (isSubscribed) onEventMessage(msg);
        return;
      default:
        return;
    }
  };

  const onClose = () => {
    if (closed) return;
    closed = true;
    const closeMs = now();
    closedAtIso = iso(closeMs);
    const pastWindow = Number.isFinite(t0LocalMs) && closeMs >= t0LocalMs + endMs;
    if (!windowEnded && !pastWindow) {
      fail(`websocket closed at ${closedAtIso} before the Observation_Window end`);
    }
    settleSubscribed({ ok: false, reason: "closed_before_subscribed" });
  };

  try {
    ws = new WS(url);
  } catch {
    // The caught error may quote the URL or more; keep a fixed reason.
    closed = true;
    closedAtIso = iso(now());
    fail("websocket_connect_failed");
    settleSubscribed({ ok: false, reason: "websocket_connect_failed" });
  }

  if (ws !== undefined) {
    ws.addEventListener("message", (/** @type {{ data: unknown }} */ e) => {
      const text = messageText(e?.data);
      if (text === null) return;
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      for (const m of Array.isArray(msg) ? msg : [msg]) onMessage(m);
    });
    ws.addEventListener("close", onClose);
    // An `error` event is followed by `close`, which records the failure.
    ws.addEventListener("error", () => {});
  }

  return {
    /** Resolves once the `subscribe_events` result succeeds (or the Capture cannot subscribe). */
    subscribed,
    /** Resolves with the Flip count when FLIP_LIMIT Flips have been seen since T0. */
    flipLimit,
    /** The `context.id` returned by the first Driver service call (Requirement 9.6). */
    setFirstContext(/** @type {string} */ contextId) {
      if (firstContextId !== null || typeof contextId !== "string" || contextId === "") return;
      firstContextId = contextId;
      resolveT0();
    },
    /** The Observation_Window has ended; a later close is not a failure. */
    endWindow() {
      windowEnded = true;
    },
    /** End the window and close the socket. */
    stop() {
      windowEnded = true;
      if (closed || ws === undefined) return;
      try {
        ws.close();
      } catch {
        // Closing an already closing socket is harmless.
      }
      onClose();
    },
    /** HA event time of T0, or null while unknown. */
    t0HaIso: () => t0HaIso,
    /** Light Flips seen since T0. */
    flipsSeen: () => flips,
    /** `completed`, or `failed` with a reason (close time on an early close). */
    status: () => ({ ...state, closedAtIso }),
    /** The Raw_Capture as stored in `raw-capture.json`. */
    snapshot: () => ({ subscribedAtIso, t0HaIso, entries: entries.slice() }),
  };
}
