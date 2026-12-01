// Declarations for scripts/lib/traces.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).

/**
 * Minimal, already-authenticated HA WebSocket wrapper. `send` receives a command without
 * `id`; the wrapper assigns the id, sends the message and resolves with the `result` field of
 * the matching successful `result` reply. It rejects on `success: false`, a close or a timeout.
 */
export interface TraceSocket {
  send(msg: Record<string, unknown>): Promise<unknown>;
}

/** One retrieved HA_Trace; `automation`, `file` and `trace` match `HaTraceFile` in reportWriter.ts. */
export interface FetchedTrace {
  /** HA automation item id; the directory name under `ha-traces/`. */
  automation: string;
  runId: string;
  /** `ha-traces/<automation>/<runId>.json`, relative to the run directory. */
  file: string;
  /** The `trace/get` result as returned by HA. */
  trace: unknown;
}

export interface FetchTracesOptions {
  /** `automation_triggered` runs per item id in the Raw_Capture window (see `countTriggered`). */
  triggeredCounts?: Record<string, number>;
  /** Configured HA_Token, redacted from every warning. */
  token?: string;
}

export interface FetchTracesResult {
  traces: FetchedTrace[];
  /** Traces per automation item id, oldest run first. */
  byAutomation: Record<string, unknown[]>;
  /** Retrieved traces and `automation_triggered` count (null when not given) per automation. */
  counts: Record<string, { traces: number; triggered: number | null }>;
  /** Redacted warnings for `ha.json` `warnings`. */
  warnings: string[];
}

export declare const HA_TRACES_DIR: "ha-traces";

export declare function fetchTraces(
  ws: TraceSocket,
  automationIds: readonly string[],
  opts?: FetchTracesOptions,
): Promise<FetchTracesResult>;

export declare function countTriggered(
  entries: readonly { event: unknown; haEventIso: string }[],
  entityToItemId?: Record<string, string>,
  window?: { windowStartIso?: string | null; windowEndIso?: string | null },
): Record<string, number>;
