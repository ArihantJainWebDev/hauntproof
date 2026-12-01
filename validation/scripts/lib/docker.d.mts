// Declarations for scripts/lib/docker.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
import type { HaEnv } from "./env.mjs";

export declare const HA_IMAGE: "ghcr.io/home-assistant/home-assistant";
export declare const HA_STABLE_TAG: string;
export declare const DEFAULT_BASE_URL: string;
export declare const PORT_BINDING: "127.0.0.1:8123:8123";
export declare const DEFAULT_POLL_MS: number;

/** Promisified `execFile` shape; the default is `promisify(child_process.execFile)`. */
export type ExecFileFn = (
  file: string,
  args: readonly string[],
  opts?: Record<string, unknown>,
) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }>;

/** The part of a fetch Response the lifecycle reads. */
export interface FetchResponseLike {
  status: number;
  json(): Promise<unknown>;
}

export type FetchFn = (url: string, init?: Record<string, unknown>) => Promise<FetchResponseLike>;

export interface DockerDeps {
  execFile?: ExecFileFn;
  fetch?: FetchFn;
  /** Epoch milliseconds; defaults to Date.now. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Defaults to env.mjs `writeEnvVar`. */
  writeEnvVar?: (
    name: string,
    value: string,
    opts?: { envPath?: string },
  ) => { ok: true } | { ok: false; name: string; reason: string };
  /** Passed to `writeEnvVar`; defaults to `validation/.env`. */
  envPath?: string;
  /** Defaults to DEFAULT_BASE_URL. */
  baseUrl?: string;
  /** Delay between readiness polls; defaults to DEFAULT_POLL_MS. */
  pollMs?: number;
}

export type Failure = { ok: false; reason: string };

export declare function resolveDigest(
  env: HaEnv,
  deps?: DockerDeps,
): Promise<{ ok: true; digest: string; source: "env" | "pulled" } | Failure>;

export declare function runArgs(absRuntimeDir: string, digest: string): string[];

/** Create a fresh runtime directory (fails when it exists) and write the config files into it. */
export declare function prepareRuntimeDir(
  runtimeDir: string,
  configFiles: Record<string, string>,
): { ok: true; runtimeDir: string } | Failure;

/** `docker run -d` on a directory prepared by `prepareRuntimeDir` (refuses an unprepared one). */
export declare function startContainer(
  runtimeDir: string,
  digest: string,
  deps?: DockerDeps,
): Promise<{ ok: true; containerId: string; runtimeDir: string } | Failure>;

/** Python binary inside the HA image used for `check_config`. */
export declare const CHECK_CONFIG_PYTHON: string;

export declare function checkConfigArgs(absRuntimeDir: string, digest: string): string[];

export interface CheckConfigResult {
  /** False when the script did not run (bad input or a Docker-level failure). */
  ran: boolean;
  valid: boolean;
  exitCode: number | null;
  /** Raw stdout and stderr (not redacted). */
  output: string;
  /** Lines that matched the error rule. */
  errorLines: string[];
  /** `ha_config_invalid: ...`, `check_config:...`, or null when valid. */
  reason: string | null;
}

/** HA's `check_config` script in the pinned image on the prepared directory. Never throws. */
export declare function checkConfig(runtimeDir: string, digest: string, deps?: DockerDeps): Promise<CheckConfigResult>;

/** `docker logs <id>` (stdout and stderr, not redacted). Never throws. */
export declare function containerLogs(
  containerId: string | null | undefined,
  deps?: DockerDeps,
): Promise<{ ok: true; output: string } | Failure>;

/** Never throws; safe to call twice. */
export declare function stopContainer(containerId: string | null | undefined, deps?: DockerDeps): Promise<void>;

export declare function waitForOnboarding(
  timeoutMs: number,
  deps?: DockerDeps,
): Promise<{ ok: true; steps: { step: string; done: boolean }[] } | Failure>;

export declare function checkApi(
  token: string,
  timeoutMs: number,
  deps?: DockerDeps,
): Promise<{ ok: true; haVersion: string } | Failure>;

/**
 * Authenticated readiness after onboarding, one time limit for all phases: `checkApi`, then
 * `/api/config` `state` RUNNING with `automation` in `components`, then every expected
 * automation id in `/api/states`. Reasons: `ha_not_running (...)`, `automations_not_loaded: ...`.
 */
export declare function waitForReady(
  timeoutMs: number,
  deps: DockerDeps & { token: string; expectedAutomationIds?: readonly string[] },
): Promise<{ ok: true; haVersion: string } | Failure>;
