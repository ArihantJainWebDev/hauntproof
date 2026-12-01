// Declarations for src/secrets.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).

export declare const TOKEN_RE: RegExp;
export declare const REDACTED: "[REDACTED]";

export interface ScanTextResult {
  match: boolean;
  /** Context around the first match with every match replaced by [REDACTED]; never the matched text. */
  snippetRedacted?: string;
}

export interface ScanFileMatch {
  file: string;
}

export declare function scanText(text: string, configuredToken?: string): ScanTextResult;
export declare function redact(text: string, configuredToken?: string): string;
export declare function scanFiles(paths: string[], configuredToken?: string): ScanFileMatch[];
export declare function resultsScan(root: string, configuredToken?: string): ScanFileMatch[];
