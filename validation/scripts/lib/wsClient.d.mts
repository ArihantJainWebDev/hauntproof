// Declarations for scripts/lib/wsClient.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
import type { TraceSocket } from "./traces.mjs";

export declare const DEFAULT_WS_REQUEST_TIMEOUT_MS: number;

/** The part of the WebSocket interface the client uses (Node's built-in `WebSocket` fits). */
export interface WsClientSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: "message", listener: (e: { data: unknown }) => void): void;
  addEventListener(type: "close" | "error", listener: (e?: unknown) => void): void;
}

export interface WsClientDeps {
  WebSocket?: new (url: string) => WsClientSocket;
  /** Auth handshake and per-request timeout; defaults to DEFAULT_WS_REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
}

/** Authenticated request/response client; fits `TraceSocket`. */
export interface WsClient extends TraceSocket {
  close(): void;
}

export declare function openWsClient(
  url: string,
  token: string,
  deps?: WsClientDeps,
): Promise<{ ok: true; client: WsClient } | { ok: false; reason: string }>;
