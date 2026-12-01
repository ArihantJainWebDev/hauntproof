// scripts/lib/wsClient.mjs
// HA_Side: a small authenticated request/response client over the HA WebSocket API, used
// for HA_Trace retrieval (`traces.mjs` `TraceSocket`, Requirement 10.1).
//
// `openWsClient(url, token, deps)` connects, answers `auth_required` with `auth`, and resolves
// once `auth_ok` arrives. `client.send(msg)` assigns the next message id, sends the command and
// resolves with the `result` field of the matching `{ type: "result", success: true }` reply;
// it rejects on `success: false`, a close or a per-request timeout.
//
// The HA_Token is sent only inside the `auth` message. It never appears in a reason, an error
// message or a log line: every message here is a fixed string or passes through `redact`.
// `WebSocket` is injectable so tests use fakes. Expected failures of `openWsClient` are values.

import { redact } from "../../src/secrets.mjs";

/** Default time allowed for the auth handshake and for each request. */
export const DEFAULT_WS_REQUEST_TIMEOUT_MS = 15_000;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Text of a socket message: string, ArrayBuffer or typed array (Buffer included).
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
 * Open an authenticated HA WebSocket client.
 * @param {string} url e.g. ws://127.0.0.1:8123/api/websocket
 * @param {string} token the HA_Token
 * @param {{ WebSocket?: new (url: string) => any, timeoutMs?: number }} [deps]
 * @returns {Promise<{ ok: true, client: { send: (msg: Record<string, unknown>) => Promise<unknown>, close: () => void } }
 *   | { ok: false, reason: string }>}
 */
export function openWsClient(url, token, deps = {}) {
  const WS = deps.WebSocket ?? globalThis.WebSocket;
  const timeoutMs =
    typeof deps.timeoutMs === "number" && deps.timeoutMs > 0 ? deps.timeoutMs : DEFAULT_WS_REQUEST_TIMEOUT_MS;

  return new Promise((resolveOpen) => {
    let authed = false;
    let settled = false;
    let closed = false;
    let nextId = 1;
    /** @type {any} */
    let ws;
    /** @type {Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
    const pending = new Map();

    /** @param {{ ok: true, client: any } | { ok: false, reason: string }} v */
    const settle = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(authTimer);
      resolveOpen(v);
    };

    const rejectAll = (/** @type {string} */ why) => {
      for (const [id, p] of pending) {
        clearTimeout(p.timer);
        pending.delete(id);
        p.reject(new Error(why));
      }
    };

    const close = () => {
      if (closed) return;
      closed = true;
      rejectAll("ws:closed");
      try {
        ws?.close();
      } catch {
        // Closing an already closing socket is harmless.
      }
    };

    /** @param {Record<string, unknown>} msg */
    const send = (msg) =>
      new Promise((resolve, reject) => {
        if (closed || !authed) {
          reject(new Error("ws:not_open"));
          return;
        }
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("ws:timeout"));
        }, timeoutMs);
        if (typeof timer === "object" && timer !== null && "unref" in timer) timer.unref();
        pending.set(id, { resolve, reject, timer });
        try {
          ws.send(JSON.stringify({ ...msg, id }));
        } catch {
          clearTimeout(timer);
          pending.delete(id);
          reject(new Error("ws:send_failed"));
        }
      });

    const client = { send, close };

    /** @param {unknown} msg */
    const onMessage = (msg) => {
      if (!isRecord(msg)) return;
      if (!authed) {
        if (msg.type === "auth_required") {
          try {
            ws.send(JSON.stringify({ type: "auth", access_token: token }));
          } catch {
            settle({ ok: false, reason: "ws:send_failed" });
            close();
          }
        } else if (msg.type === "auth_ok") {
          authed = true;
          settle({ ok: true, client });
        } else if (msg.type === "auth_invalid") {
          settle({ ok: false, reason: "ws:auth_invalid" });
          close();
        }
        return;
      }
      if (msg.type !== "result" || typeof msg.id !== "number") return;
      const p = pending.get(msg.id);
      if (p === undefined) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.success === true) {
        p.resolve(msg.result);
      } else {
        const err = isRecord(msg.error) ? msg.error : {};
        const code = typeof err.code === "string" ? err.code : "error";
        const text = typeof err.message === "string" ? err.message : "";
        p.reject(new Error(redact(`ws:${code}${text === "" ? "" : `: ${text.slice(0, 200)}`}`, token)));
      }
    };

    const authTimer = setTimeout(() => {
      settle({ ok: false, reason: "ws:auth_timeout" });
      close();
    }, timeoutMs);
    if (typeof authTimer === "object" && authTimer !== null && "unref" in authTimer) authTimer.unref();

    try {
      ws = new WS(url);
    } catch {
      // The caught error may quote the URL or more; keep a fixed reason.
      closed = true;
      settle({ ok: false, reason: "ws:connect_failed" });
      return;
    }
    ws.addEventListener("message", (/** @type {{ data: unknown }} */ e) => {
      const text = messageText(e?.data);
      if (text === null) return;
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      for (const m of Array.isArray(parsed) ? parsed : [parsed]) onMessage(m);
    });
    ws.addEventListener("close", () => {
      closed = true;
      rejectAll("ws:closed");
      settle({ ok: false, reason: "ws:closed_before_auth" });
    });
    // An `error` event is followed by `close`, which records the failure.
    ws.addEventListener("error", () => {});
  });
}
