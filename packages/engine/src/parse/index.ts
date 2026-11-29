import type { IR } from "../types";

/** Placeholder: returns an empty IR. Replaced by the real pipeline in later tasks. */
export function parseAutomations(_text: string): IR {
  return {
    automations: [],
    coverage: { supported: 0, total: 0, unsupported: [] },
    diagnostics: [],
  };
}
