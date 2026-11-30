import fc from "fast-check";

/** Every UI property runs at least this many times. */
export const MIN_RUNS = 100;

function envNumber(name: string): number | undefined {
  const raw = typeof process !== "undefined" ? process.env[name] : undefined;
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isInteger(value) ? value : undefined;
}

function reporter<Ts>(details: fc.RunDetails<Ts>) {
  if (!details.failed) return;
  // Printed so the failure can be replayed with FC_SEED and FC_PATH.
  console.error(`[fast-check] property failed: seed=${details.seed} path=${details.counterexamplePath ?? ""}`);
  throw new Error(fc.defaultReportMessage(details) ?? `Property failed with seed ${details.seed}`);
}

function params<Ts>(overrides: fc.Parameters<Ts>): fc.Parameters<Ts> {
  const seed = envNumber("FC_SEED");
  const path = typeof process !== "undefined" ? process.env.FC_PATH : undefined;
  return {
    ...overrides,
    numRuns: Math.max(MIN_RUNS, overrides.numRuns ?? MIN_RUNS),
    ...(seed !== undefined ? { seed } : {}),
    ...(path ? { path } : {}),
    reporter,
  };
}

/** Runs a synchronous property with at least MIN_RUNS runs and prints {seed, path} on failure. */
export function assertProperty<Ts>(property: fc.IProperty<Ts>, overrides: fc.Parameters<Ts> = {}): void {
  fc.assert(property, params(overrides));
}

/** Async variant of assertProperty. */
export async function assertAsyncProperty<Ts>(property: fc.IAsyncProperty<Ts>, overrides: fc.Parameters<Ts> = {}): Promise<void> {
  await fc.assert(property, params(overrides));
}

export { fc };
