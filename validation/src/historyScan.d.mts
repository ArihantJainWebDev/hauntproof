// Declarations for src/historyScan.mjs (Requirement 1.15: `.ts` files import it and allowJs is off).
export declare const RESULTS_PATHSPEC: "validation/results";
export declare const RESULTS_PREFIX: "validation/results/";
export declare const WORKING_TREE_COMMAND: readonly ["git", "ls-files", "--", "validation/results"];
export declare const HISTORY_COMMAND: readonly ["git", "log", "-p", "--all", "--", "validation/results"];
export declare const SECRET_SCAN_COMMAND: "node scripts/scan-history.mjs";

export interface ScanPassResult {
  matchCount: number;
  /** Commit (`<sha>` or `<sha>:<file>`) or file names; never the matched text. */
  locations: string[];
}

export interface SecretScanRecord {
  command: string;
  gitCommands: string[];
  scanDateIso: string;
  matchCount: number;
  locations: string[];
  workingTree: ScanPassResult & { unreadable: string[] };
  history: ScanPassResult;
}

export declare function scanGitText(text: string): ScanPassResult;
export declare function filterGitTextToPrefix(text: string, prefix?: string): string;
export declare function scanResultsHistory(text: string): ScanPassResult;
export declare function filterFilesToPrefix(files: readonly string[], prefix?: string): string[];
export declare function scanWorkingTree(entries: Array<{ file: string; text: string }>): ScanPassResult;
export declare function buildSecretScanRecord(input: {
  scanDateIso: string;
  workingTree: ScanPassResult;
  unreadable?: string[];
  history: ScanPassResult;
}): SecretScanRecord;
