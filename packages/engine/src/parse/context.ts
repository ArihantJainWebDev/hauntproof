import type { CoverageItem, Diagnostic } from "../types";

/** Internal accumulator, created once per parseAutomations call (no module-level state). */
export interface ParseCtx {
  diagnostics: Diagnostic[];
  /** Becomes Coverage.unsupported. */
  unsupported: CoverageItem[];
  totalConstructs: number;
  supportedConstructs: number;
}

export function createCtx(): ParseCtx {
  return { diagnostics: [], unsupported: [], totalConstructs: 0, supportedConstructs: 0 };
}
