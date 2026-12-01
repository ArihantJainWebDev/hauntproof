// Declarations for scripts/lib/driver.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).

import type { ScenarioDefinition } from "../../src/scenario.mjs";
import type { CallLogEntry, SafetyStopRecord } from "../../src/runRecord.mjs";
import type { CaptureHandle } from "./capture.mjs";

/** Safety_Stop timeout after T0: 30 s (Requirement 8.1). */
export declare const SAFETY_TIMEOUT_MS: number;
/** Lateness threshold for a timing warning (Requirement 7.8). */
export declare const LATE_WARNING_MS: 250;
/** Loopback REST endpoint of the HA_Instance. */
export declare const DEFAULT_BASE_URL: string;

export type SafetyStopReason = SafetyStopRecord["reason"];

/** `ha.json` `automationsOn` (Requirements 8.6 to 8.8). `status` is 0 on a connection failure. */
export interface AutomationsOnRecord {
  status: number;
  allOn: boolean;
  entities: string[];
}

/** The part of a `fetch` response the Driver reads (the built-in `Response` fits). */
export interface DriverResponse {
  status: number;
  json(): Promise<unknown>;
}

/** The part of `fetch` the Driver uses (the built-in `fetch` fits). */
export type DriverFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<DriverResponse>;

export interface DriverDeps {
  fetch?: DriverFetch;
  /** Epoch milliseconds; defaults to Date.now. */
  now?: () => number;
  /** Resolves after `ms`; `signal` aborts the wait early (a fake may ignore it). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>;
}

/**
 * Per-Run context. The same object must be passed to `runSchedule` and every `safetyStop`
 * call of a Run: the Safety_Stop runs once per context object.
 */
export interface DriverContext {
  /** Defaults to DEFAULT_BASE_URL. */
  baseUrl?: string;
  /** The HA_Token; sent only in the Authorization header. */
  token: string;
  /** Required by `runSchedule`. */
  capture?: CaptureHandle;
}

export interface SafetyStopResult {
  /** The `automation.turn_off` call returned 2xx. */
  ok: boolean;
  /** HTTP status of `automation.turn_off`, null on a connection failure. */
  status: number | null;
  record: SafetyStopRecord;
  /** Redacted warnings for `ha.json` `warnings`. */
  warnings: string[];
}

export type EnableAutomationsResult =
  | { ok: true; record: AutomationsOnRecord }
  | {
      ok: false;
      reason: "automations_not_on";
      record: AutomationsOnRecord;
      /** The entities concerned: those not `on`, or every automation when the call failed. */
      entities: string[];
      /** Redacted, human-readable cause. */
      detail: string;
    };

export interface RunScheduleResult {
  status: "completed" | "failed";
  /** e.g. "driver:500", "driver:connection_failed", "capture:auth_invalid", "mapping:unmapped_stimulus"; null when completed. */
  reason: string | null;
  /** `ha.json` `driverCalls`. */
  calls: CallLogEntry[];
  /** Redacted warnings: late stimuli, missing context id, Safety_Stop problems. */
  warnings: string[];
  /** The call that failed with its status (Requirement 7.7), else null. */
  failedCall: CallLogEntry | null;
  /** Null when the Run failed before any stimulus. */
  safetyStop: SafetyStopRecord | null;
  /** `schedule.endMs` on a normal end, else the Safety_Stop offset; null when no Safety_Stop ran. */
  windowEndMs: number | null;
  flipsSeen: number;
}

export declare function runSchedule(
  def: ScenarioDefinition,
  ctx: DriverContext,
  deps?: DriverDeps,
): Promise<RunScheduleResult>;

export declare function safetyStop(
  ctx: DriverContext,
  reason: SafetyStopReason,
  deps?: DriverDeps,
): Promise<SafetyStopResult>;

export declare function enableAutomations(
  ctx: DriverContext,
  deps?: DriverDeps,
): Promise<EnableAutomationsResult>;
