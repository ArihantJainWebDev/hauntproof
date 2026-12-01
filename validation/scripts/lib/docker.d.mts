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

export interface StartDeps extends DockerDeps {
  /** Relative path -> contents, written into the new runtime directory before `docker run`. */
  configFiles?: Record<string, string>;
}

export type Failure = { ok: false; reason: string };

export declare function resolveDigest(
  env: HaEnv,
  deps?: DockerDeps,
): Promise<{ ok: true; digest: string; source: "env" | "pulled" } | Failure>;

export declare function runArgs(absRuntimeDir: string, digest: string): string[];

export declare function startContainer(
  runtimeDir: string,
  digest: string,
  deps?: StartDeps,
): Promise<{ ok: true; containerId: string; runtimeDir: string } | Failure>;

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

/** Authenticated readiness after onboarding: `checkApi(deps.token, timeoutMs, deps)`. */
export declare function waitForReady(
  timeoutMs: number,
  deps: DockerDeps & { token: string },
): Promise<{ ok: true; haVersion: string } | Failure>;
