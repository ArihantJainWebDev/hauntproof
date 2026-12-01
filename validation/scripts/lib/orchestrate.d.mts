// Declarations for scripts/lib/orchestrate.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
import type { CommandMappingError } from "../../src/commandMapping.mjs";
import type { CaptureSocket } from "./capture.mjs";
import type { ExecFileFn, FetchFn } from "./docker.mjs";

export declare const VALIDATION_DIR: string;
export declare const DEFAULT_RESULTS_DIR: string;
export declare const DEFAULT_RUNTIME_ROOT: string;
export declare const DEFAULT_REPO_ROOT: string;
export declare const DEFAULT_BASE_URL: string;
export declare const DEFAULT_STARTUP_TIMEOUT_MS: number;

/** Run_Record names relative to the run directory (`ha.json` `files`). */
export declare const RUN_FILES: Readonly<{
  haJson: "ha.json";
  rawCapture: "raw-capture.json";
  haTraces: "ha-traces/";
  generated: "generated/";
  scenario: "scenario/";
  haCheckConfig: "ha-check-config.txt";
  haContainerLog: "ha-container-log.txt";
}>;

/** Every dependency is optional; the defaults are the real ones. */
export interface OrchestrateDeps {
  /** Promisified execFile, used for `docker` and `git rev-parse HEAD`. */
  execFile?: ExecFileFn;
  /** Used by the lifecycle, onboarding, the automation list and the Driver. */
  fetch?: FetchFn;
  /** Used by onboarding, the Capture and the trace client. */
  WebSocket?: new (url: string) => CaptureSocket;
  /** Epoch milliseconds; defaults to Date.now. */
  now?: () => number;
  /** Resolves after `ms`; `signal` aborts the wait early (a fake may ignore it). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>;
  /** Receives every console line, already redacted; defaults to console.log. */
  log?: (line: string) => void;
  /** Defaults to `validation/scenarios`. */
  scenariosDir?: string;
  /** Defaults to `validation/results`. */
  resultsDir?: string;
  /** Defaults to `validation/ha-runtime`. */
  runtimeRoot?: string;
  /** Working directory of `git rev-parse HEAD`; defaults to the repository root. */
  repoRoot?: string;
  /** Defaults to `validation/.env`. */
  envPath?: string;
  /** Defaults to `HP_HA_BASE_URL` from `.env`, else DEFAULT_BASE_URL. */
  baseUrl?: string;
  /** Defaults to the base URL with `ws` scheme and `/api/websocket`. */
  wsUrl?: string;
  /** The onboarding wait, and the whole readiness wait after onboarding; defaults to DEFAULT_STARTUP_TIMEOUT_MS. */
  startupTimeoutMs?: number;
  /** Readiness poll interval passed to docker.mjs. */
  pollMs?: number;
  /** Trace client auth and per-request timeout. */
  wsTimeoutMs?: number;
  /** Recorded as `ha.json` `nodeVersion`; defaults to process.version. */
  nodeVersion?: string;
  /** Host identity scrubbed from saved logs and lines; defaults to `node:os` homedir(), userInfo().username, hostname(). */
  host?: PrivacyHost;
  /** Onboarding owner password source; defaults to 24 random bytes as base64url. Memory only. */
  password?: () => string;
}

export interface PrivacyHost {
  homedir?: string;
  username?: string;
  hostname?: string;
}

export interface PrivacyIds extends PrivacyHost {
  haUsername?: string;
  haDisplayName?: string;
}

export declare const PRIVACY_PLACEHOLDERS: Readonly<{
  userPath: "<USER_PATH>";
  hostname: "<HOSTNAME>";
  haUser: "<HA_USER>";
  osUser: "<REDACTED>";
}>;

/** Replaces the home path, OS user name, hostname and onboarding owner name in `text`. Pure. */
export declare function makePrivacyScrubber(ids: PrivacyIds): (text: string) => string;

export interface RunScenarioResult {
  /** True only when the Run completed and `ha.json` was written. */
  ok: boolean;
  scenarioId: string;
  /** Null when no run directory was reserved (definition or mapping error). */
  run: number | null;
  runDir: string | null;
  status: "completed" | "failed";
  /** Redacted; null when completed. */
  reason: string | null;
  /** Path of the written `ha.json` (or `ha.json.gz`). */
  haJsonPath?: string;
  /** The Command_Mapping error when the Run was not started for that reason. */
  error?: CommandMappingError;
}

export declare function runScenarioOnHa(id: string, deps?: OrchestrateDeps): Promise<RunScenarioResult>;
