// Declarations for scripts/lib/onboard.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
import type { writeEnvVar } from "./env.mjs";

export declare const DEFAULT_BASE_URL: string;
export declare const CLIENT_ID: "http://127.0.0.1:8123/";
export declare const CLIENT_NAME: "hauntproof-validation";
export declare const TOKEN_LIFESPAN_DAYS: 365;
export declare const DEFAULT_WS_TIMEOUT_MS: number;
export declare const OWNER_USERNAME: "hauntproof";
export declare const OWNER_NAME: "Hauntproof Validation";
export declare const ONBOARDING_STEPS: readonly [
  "users",
  "auth_token",
  "websocket_auth",
  "long_lived_token",
  "write_env",
];
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** The part of the WebSocket interface onboarding uses (Node's built-in `WebSocket` fits). */
export interface OnboardSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: "message", listener: (e: { data: unknown }) => void): void;
  addEventListener(type: "close" | "error", listener: (e?: unknown) => void): void;
}

export interface OnboardOptions {
  /** Defaults to DEFAULT_BASE_URL. */
  baseUrl?: string;
  /** Defaults to `<baseUrl as ws>/api/websocket`. */
  wsUrl?: string;
  /** Time allowed for the WebSocket token step; defaults to DEFAULT_WS_TIMEOUT_MS. */
  wsTimeoutMs?: number;
  /** `.env` path passed to `writeEnvVar`; defaults to `validation/.env`. */
  envPath?: string;
}

export interface OnboardDeps {
  fetch?: typeof fetch;
  WebSocket?: new (url: string) => OnboardSocket;
  writeEnvVar?: typeof writeEnvVar;
  /** Owner password source; defaults to 24 random bytes (node:crypto) as base64url. Never stored or logged. */
  password?: () => string;
}

/**
 * `token` is the HA_Token, also written to `.env` as `HP_HA_TOKEN`. It is returned only so the Run
 * can use it in memory; never log it or put it in a Run_Record. `reason` is `onboarding:<step>`.
 */
export type OnboardResult =
  | { ok: true; token: string }
  | { ok: false; step: OnboardingStep; reason: string };

export declare function onboard(opts?: OnboardOptions, deps?: OnboardDeps): Promise<OnboardResult>;
