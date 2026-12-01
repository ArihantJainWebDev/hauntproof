// Declarations for src/runRecord.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).

import type { ScenarioDefinition } from "./scenario.mjs";

export declare const HA_RUN_SCHEMA: "hauntproof.ha-run/1";
export declare const GZIP_THRESHOLD_BYTES: number;

export interface RawCaptureEntry {
  event: unknown;
  haEventIso: string;
  localReceiptIso: string;
}

export interface RawCapture {
  subscribedAtIso: string;
  t0HaIso: string | null;
  entries: RawCaptureEntry[];
}

export interface CallLogEntry {
  scheduledAtMs: number;
  sentAtMs: number;
  localSendIso: string;
  path: string;
  entityId: string;
  status: number;
  contextId?: string;
}

export interface SafetyStopRecord {
  reason: "schedule_end" | "timeout_30s" | "flips_20" | "error";
  offsetMs: number;
  automations: string[];
}

export interface HaRunFile {
  schema: "hauntproof.ha-run/1";
  scenarioId: string;
  run: number;
  scenarioSha256: string;
  status: "completed" | "failed";
  statusReason: string | null;
  imageDigest?: string;
  haVersion?: string;
  gitCommit?: string;
  nodeVersion?: string;
  t0HaIso?: string | null;
  finishedAtIso?: string;
  windowEndMs?: number;
  driverCalls?: CallLogEntry[];
  automationsOn?: { status: number; allOn: boolean; entities: string[] };
  safetyStop?: SafetyStopRecord;
  flipsSeen?: number;
  warnings?: string[];
  files?: {
    rawCapture: string;
    haTraces: string;
    generated: string;
    scenario: string;
    /** Redacted `check_config` output, when it ran. */
    haCheckConfig?: string;
    /** Redacted `docker logs` of the HA container, saved before it is removed. */
    haContainerLog?: string;
  };
}

export interface WriteRunFileOptions {
  /** The configured HA_Token; checked in addition to the JWT shape. */
  token?: string;
}

export type WriteRunFileResult =
  | { ok: true; path: string; gzipped: boolean }
  | { ok: false; reason: string };

export type ReadRunFileResult =
  | { ok: true; value: unknown; text: string; path: string; gzipped: boolean }
  | { ok: false; reason: string };

export type NextRunDirResult = { ok: true; run: number; dir: string } | { ok: false; reason: string };

export declare function stableStringify(value: unknown): string;
export declare function writeRunFile(
  runDir: string,
  name: string,
  content: unknown,
  opts?: WriteRunFileOptions,
): WriteRunFileResult;
export declare function readRunFile(runDir: string, name: string): ReadRunFileResult;
export declare function nextRunDir(resultsDir: string, scenarioId: string): NextRunDirResult;
export declare function knownLimitations(def: Pick<ScenarioDefinition, "json">): string[];
