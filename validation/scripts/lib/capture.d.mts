// Declarations for scripts/lib/capture.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
import type { ScenarioDefinition } from "../../src/scenario.mjs";
import type { RawCapture } from "../../src/runRecord.mjs";

export declare const FLIP_LIMIT: 20;
export declare const DEFAULT_WS_URL: string;

/** The part of the WebSocket interface the Capture uses (Node's built-in `WebSocket` fits). */
export interface CaptureSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: "message", listener: (e: { data: unknown }) => void): void;
  addEventListener(type: "close" | "error", listener: (e?: unknown) => void): void;
}

export interface CaptureOptions {
  /** The HA_Token; sent only in the `auth` message, never stored or logged. */
  token: string;
  /** Defaults to DEFAULT_WS_URL. */
  url?: string;
  /** Called once when FLIP_LIMIT light Flips have been seen since T0. */
  onFlipLimit?: (flips: number) => void;
}

export interface CaptureDeps {
  WebSocket?: new (url: string) => CaptureSocket;
  /** Epoch milliseconds; defaults to Date.now. */
  now?: () => number;
}

export type SubscribedResult = { ok: true; subscribedAtIso: string } | { ok: false; reason: string };

export interface CaptureStatus {
  status: "completed" | "failed";
  reason: string | null;
  closedAtIso: string | null;
}

export interface CaptureHandle {
  subscribed: Promise<SubscribedResult>;
  flipLimit: Promise<number>;
  setFirstContext(contextId: string): void;
  endWindow(): void;
  stop(): void;
  t0HaIso(): string | null;
  flipsSeen(): number;
  status(): CaptureStatus;
  snapshot(): RawCapture;
}

export declare function openCapture(
  def: ScenarioDefinition,
  opts: CaptureOptions,
  deps?: CaptureDeps,
): CaptureHandle;
