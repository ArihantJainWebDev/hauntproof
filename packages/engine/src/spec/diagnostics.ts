import type { Diagnostic, SourceRange } from "../types";

/**
 * Diagnostic constructors for the Spec_Engine. Deliberately independent of
 * `parse/diagnostics.ts` (design: "own diagnostic constructors"; Req 21.4).
 */
export interface DiagnosticExtras {
  suggestion?: string;
  range?: SourceRange;
  path?: Array<string | number>;
}

const FALLBACK_MESSAGE = "unspecified house spec diagnostic";

function make(
  severity: Diagnostic["severity"],
  message: string,
  extras?: DiagnosticExtras,
): Diagnostic {
  // Req 21.5: every Diagnostic has a non-empty message.
  const text = typeof message === "string" && message.trim() !== "" ? message : FALLBACK_MESSAGE;
  const d: Diagnostic = { severity, message: text };
  if (extras?.suggestion !== undefined) d.suggestion = extras.suggestion;
  if (extras?.range !== undefined) d.range = extras.range;
  if (extras?.path !== undefined) d.path = extras.path;
  return d;
}

export function err(message: string, extras?: DiagnosticExtras): Diagnostic {
  return make("error", message, extras);
}

export function warn(message: string, extras?: DiagnosticExtras): Diagnostic {
  return make("warning", message, extras);
}

export function info(message: string, extras?: DiagnosticExtras): Diagnostic {
  return make("info", message, extras);
}
