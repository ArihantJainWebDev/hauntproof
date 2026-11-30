// MOCK DATA for UI development only. Not an engine result. HP_MOCK_MARKER
import type { Diagnostic } from "@hauntproof/engine";
import type { SpecCheckService } from "../types";

const PATTERNS = ["THE HOUSE SHALL NOT ", "WHILE ", "WHEN "];

/**
 * Scripted house-spec check: flags each non-empty line that does not start with
 * one of the three EARS pattern keywords. It does not parse the sentence.
 */
export function mockSpecDiagnostics(text: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  text.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (!line || PATTERNS.some((pattern) => line.startsWith(pattern))) return;
    const col = raw.length - raw.trimStart().length + 1;
    diagnostics.push({
      severity: "warning",
      message: "Mock check: this sentence does not start with a supported pattern.",
      suggestion: "Start with THE HOUSE SHALL NOT, WHILE or WHEN.",
      range: { start: { line: index + 1, col }, end: { line: index + 1, col: raw.length + 1 } },
    });
  });
  return diagnostics;
}

export const specCheckMock: SpecCheckService = {
  isMock: true,
  check: (text) => Promise.resolve(mockSpecDiagnostics(text)),
};
