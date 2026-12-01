// scripts/lib/onboard.mjs
// HA_Side onboarding and long-lived token (Requirements 3.8, 17.1, 17.3).
//
// The intended mechanism (design "Onboarding and token", verified against HA `core` `dev`,
// to be re-verified against the pinned digest on the first real Run):
//   1. `POST /api/onboarding/users` `{ name, username, password, language, client_id }` -> `{ auth_code }`
//   2. `POST /auth/token` (form-encoded) `grant_type=authorization_code`, `code`, `client_id`
//      -> `{ access_token, refresh_token }` (kept in memory only, never returned)
//   3. WebSocket `auth` with the access token, wait for `auth_ok`, then
//      `{ id, type: "auth/long_lived_access_token", client_name, lifespan }` -> `{ result: "<HA_Token>" }`
// The HA_Token is written to `validation/.env` as `HP_HA_TOKEN` through `writeEnvVar`.
//
// No success is assumed: a step whose response shape differs returns `{ ok: false, step, reason }`
// naming the step. No returned or thrown message contains the password, the auth code, the access
// token or the HA_Token; every reason is a fixed string passed through `redact`.
//
// On success the HA_Token is also returned to the caller in the dedicated `token` field so the
// Run (task 11.1) can use it in memory without re-reading `.env`. The caller must never log that
// field or put it in a Run_Record.
//
// The owner password is generated per call with node:crypto and is never stored, returned or logged.
// `fetch`, `WebSocket`, `writeEnvVar` and the `.env` path are injectable so tests use fakes.

import { randomBytes } from "node:crypto";
import { redact } from "../../src/secrets.mjs";
import { writeEnvVar as realWriteEnvVar } from "./env.mjs";

/** Loopback base URL of the HA_Instance (Requirement 2.5). */
export const DEFAULT_BASE_URL = "http://127.0.0.1:8123";

/** IndieAuth client id; HA verifies it against the request host. */
export const CLIENT_ID = "http://127.0.0.1:8123/";

/** `client_name` of the long-lived access token. */
export const CLIENT_NAME = "hauntproof-validation";

/** Lifespan of the long-lived access token, in days. */
export const TOKEN_LIFESPAN_DAYS = 365;

/** Onboarding owner username; the Run scrubs it from saved logs as `<HA_USER>`. */
export const OWNER_USERNAME = "hauntproof";

/** Onboarding owner display name; scrubbed like the username. */
export const OWNER_NAME = "Hauntproof Validation";

/** Default time allowed for the WebSocket token step (not a Scenario time; see the single-source check). */
export const DEFAULT_WS_TIMEOUT_MS = 45_000;

/** Message id of the `auth/long_lived_access_token` request. */
const TOKEN_REQUEST_ID = 1;

/** The onboarding steps, in order; a failure names one of them. */
export const ONBOARDING_STEPS = /** @type {const} */ ([
  "users",
  "auth_token",
  "websocket_auth",
  "long_lived_token",
  "write_env",
]);

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isRecord(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** @param {unknown} v @returns {v is string} */
function isNonEmptyString(v) {
  return typeof v === "string" && v !== "";
}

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

/** `http://host:port` -> `ws://host:port/api/websocket` (https -> wss). @param {string} baseUrl */
function wsUrlFor(baseUrl) {
  return `${baseUrl.replace(/\/+$/, "").replace(/^http/, "ws")}/api/websocket`;
}

/**
 * POST and parse a JSON body. Any failure (connection, non-2xx, non-JSON) yields null;
 * the caught error is dropped because it may quote the request.
 * @param {typeof fetch} fetchFn
 * @param {string} url
 * @param {RequestInit} init
 * @returns {Promise<unknown | null>}
 */
async function postJson(fetchFn, url, init) {
  try {
    const res = await fetchFn(url, { ...init, method: "POST" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Step 3: exchange the access token for a long-lived HA_Token over the WebSocket API.
 * @param {new (url: string) => any} WS
 * @param {string} url
 * @param {string} accessToken
 * @param {number} timeoutMs
 * @returns {Promise<{ ok: true, token: string } | { ok: false, step: "websocket_auth" | "long_lived_token" }>}
 */
function longLivedToken(WS, url, accessToken, timeoutMs) {
  return new Promise((resolve) => {
    /** @type {"websocket_auth" | "long_lived_token"} */
    let step = "websocket_auth";
    let done = false;
    /** @type {any} */
    let ws;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;

    /** @param {{ ok: true, token: string } | { ok: false, step: "websocket_auth" | "long_lived_token" }} v */
    const finish = (v) => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        // Closing an already closing socket is harmless.
      }
      resolve(v);
    };
    const failHere = () => finish({ ok: false, step });

    /** @param {unknown} msg */
    const send = (msg) => {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        failHere();
      }
    };

    /** @param {unknown} msg */
    const onMessage = (msg) => {
      if (!isRecord(msg)) return;
      if (step === "websocket_auth") {
        if (msg.type === "auth_required") {
          send({ type: "auth", access_token: accessToken });
        } else if (msg.type === "auth_ok") {
          step = "long_lived_token";
          send({
            id: TOKEN_REQUEST_ID,
            type: "auth/long_lived_access_token",
            client_name: CLIENT_NAME,
            lifespan: TOKEN_LIFESPAN_DAYS,
          });
        } else if (msg.type === "auth_invalid") {
          failHere();
        }
        return;
      }
      if (msg.type !== "result" || msg.id !== TOKEN_REQUEST_ID) return;
      if (msg.success === true && isNonEmptyString(msg.result) && !/\s/.test(msg.result)) {
        finish({ ok: true, token: msg.result });
      } else {
        failHere();
      }
    };

    try {
      ws = new WS(url);
    } catch {
      failHere();
      return;
    }
    timer = setTimeout(failHere, timeoutMs);
    ws.addEventListener("message", (/** @type {{ data: unknown }} */ e) => {
      const text = messageText(e?.data);
      if (text === null) return;
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      for (const m of Array.isArray(parsed) ? parsed : [parsed]) {
        if (done) return;
        onMessage(m);
      }
    });
    ws.addEventListener("close", failHere);
    // An `error` event is followed by `close`, which records the failure.
    ws.addEventListener("error", () => {});
  });
}

/**
 * Onboard a fresh HA_Instance and write the HA_Token to `validation/.env`.
 *
 * @param {{ baseUrl?: string, wsUrl?: string, wsTimeoutMs?: number, envPath?: string }} [opts]
 * @param {{
 *   fetch?: typeof fetch,
 *   WebSocket?: new (url: string) => any,
 *   writeEnvVar?: typeof realWriteEnvVar,
 *   password?: () => string,
 * }} [deps]
 * @returns {Promise<{ ok: true, token: string } | { ok: false, step: string, reason: string }>}
 */
export async function onboard(opts = {}, deps = {}) {
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const WS = deps.WebSocket ?? globalThis.WebSocket;
  const writeEnv = deps.writeEnvVar ?? realWriteEnvVar;
  const baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const wsUrl = opts.wsUrl ?? wsUrlFor(baseUrl);
  const wsTimeoutMs = opts.wsTimeoutMs ?? DEFAULT_WS_TIMEOUT_MS;

  /** Every secret seen so far, so no reason can carry one even by accident. */
  /** @type {string[]} */
  const secrets = [];
  /** @param {string} step */
  const fail = (step) => {
    let reason = `onboarding:${step}`;
    for (const s of secrets) reason = redact(reason, s);
    return { ok: /** @type {const} */ (false), step, reason };
  };

  // Step 1: create the owner user.
  const password = deps.password !== undefined ? deps.password() : randomBytes(24).toString("base64url");
  secrets.push(password);
  const users = await postJson(fetchFn, `${baseUrl}/api/onboarding/users`, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: OWNER_NAME,
      username: OWNER_USERNAME,
      password,
      language: "en",
      client_id: CLIENT_ID,
    }),
  });
  if (!isRecord(users) || !isNonEmptyString(users.auth_code)) return fail("users");
  const authCode = users.auth_code;
  secrets.push(authCode);

  // Step 2: exchange the auth code for a short-lived access token (memory only).
  const tokenRes = await postJson(fetchFn, `${baseUrl}/auth/token`, {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: authCode,
      client_id: CLIENT_ID,
    }).toString(),
  });
  if (!isRecord(tokenRes) || !isNonEmptyString(tokenRes.access_token)) return fail("auth_token");
  const accessToken = tokenRes.access_token;
  secrets.push(accessToken);

  // Step 3: long-lived HA_Token over the WebSocket API.
  const lived = await longLivedToken(WS, wsUrl, accessToken, wsTimeoutMs);
  if (!lived.ok) return fail(lived.step);
  secrets.push(lived.token);

  // Step 4: write it to `validation/.env`.
  const written = writeEnv(
    "HP_HA_TOKEN",
    lived.token,
    opts.envPath !== undefined ? { envPath: opts.envPath } : {},
  );
  if (!written.ok) return fail("write_env");

  return { ok: true, token: lived.token };
}
