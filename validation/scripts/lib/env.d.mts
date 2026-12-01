// Declarations for scripts/lib/env.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).

export type EnvVarName = "HP_HA_TOKEN" | "HP_HA_DIGEST" | "HP_HA_BASE_URL";

/** Known variables with a real (non-empty, non-placeholder) value. */
export type HaEnv = Partial<Record<EnvVarName, string>>;

export interface EnvOptions {
  /** Defaults to `validation/.env` resolved from the module location. */
  envPath?: string;
}

export declare const DEFAULT_ENV_PATH: string;
export declare const ENV_VARS: readonly ["HP_HA_TOKEN", "HP_HA_DIGEST", "HP_HA_BASE_URL"];

export declare function parseEnv(text: string): HaEnv;
export declare function readEnv(opts?: EnvOptions): HaEnv;
export declare function requireToken(
  opts?: EnvOptions,
): { ok: true; token: string } | { ok: false; missing: "HP_HA_TOKEN" };
export declare function writeEnvVar(
  name: string,
  value: string,
  opts?: EnvOptions,
):
  | { ok: true }
  | { ok: false; name: string; reason: "unknown_variable" | "invalid_value" | "write_failed" };
