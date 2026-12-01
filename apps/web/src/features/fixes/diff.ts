export interface DiffRow {
  kind: "context" | "add" | "remove" | "hunk" | "file";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Splits a unified diff into rows with source line numbers. The text is kept verbatim and rendered as text.
 * `--- ` and `+++ ` are file headers only before the first hunk; inside a hunk they are a
 * removed line starting with `-- ` or an added line starting with `++ `.
 */
export function parseUnifiedDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    const hunk = HUNK.exec(line);
    if (hunk) {
      inHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      rows.push({ kind: "hunk", oldLine: null, newLine: null, text: line });
    } else if (!inHunk && (line.startsWith("--- ") || line.startsWith("+++ "))) {
      rows.push({ kind: "file", oldLine: null, newLine: null, text: line });
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", oldLine: null, newLine: newLine++, text: line.slice(1) });
    } else if (line.startsWith("-")) {
      rows.push({ kind: "remove", oldLine: oldLine++, newLine: null, text: line.slice(1) });
    } else if (line.length > 0 || rows.length > 0) {
      rows.push({ kind: "context", oldLine: oldLine++, newLine: newLine++, text: line.startsWith(" ") ? line.slice(1) : line });
    }
  }
  return rows;
}
