/**
 * Test-local copy of `applyUnifiedDiff` from `apps/web/src/features/fixes/applyDiff.ts`.
 *
 * The engine tests must not import from `apps/web`, so the algorithm is copied here
 * unchanged. It is the reader the web app uses for `FixResult.diff`, so a diff that this
 * copy applies correctly is one the web app applies correctly (Requirement 7.4).
 * Keep it in sync with the web file if that file changes. Used by `diff.test.ts`
 * (task 2.6) and the diff round-trip property (task 5.5).
 */
export type ApplyResult = { ok: true; text: string } | { ok: false; reason: string };

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

interface Hunk {
  oldStart: number;
  lines: Array<{ kind: " " | "+" | "-"; text: string }>;
}

function parseHunks(diff: string): Hunk[] | string {
  const hunks: Hunk[] = [];
  let current: Hunk | null = null;
  for (const line of diff.split("\n")) {
    const header = HUNK.exec(line);
    if (header) {
      current = { oldStart: Number(header[1]), lines: [] };
      hunks.push(current);
      continue;
    }
    if (!current) {
      if (line.startsWith("--- ") || line.startsWith("+++ ") || line === "") continue;
      return "The fix diff has lines before its first hunk.";
    }
    if (line === "\\ No newline at end of file") continue;
    const kind = line[0];
    if (kind === " " || kind === "+" || kind === "-") current.lines.push({ kind, text: line.slice(1) });
    else if (line === "") current.lines.push({ kind: " ", text: "" });
    else return `The fix diff has an unreadable line: ${JSON.stringify(line.slice(0, 40))}.`;
  }
  if (hunks.length === 0) return "The fix diff has no changes.";
  return hunks;
}

export function applyUnifiedDiff(source: string, diff: string): ApplyResult {
  const hunks = parseHunks(diff);
  if (typeof hunks === "string") return { ok: false, reason: hunks };
  // A trailing blank context line from a final newline in the diff text is not part of a hunk.
  for (const hunk of hunks) {
    while (hunk.lines.length > 0 && hunk.lines[hunk.lines.length - 1].kind === " " && hunk.lines[hunk.lines.length - 1].text === "") hunk.lines.pop();
  }
  const lines = source.split("\n");
  const out: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const start = Math.max(0, hunk.oldStart - 1);
    if (start < cursor) return { ok: false, reason: "The fix diff has overlapping hunks." };
    out.push(...lines.slice(cursor, start));
    let at = start;
    for (const { kind, text } of hunk.lines) {
      if (kind === "+") {
        out.push(text);
        continue;
      }
      if (lines[at] !== text) {
        return { ok: false, reason: `Line ${at + 1} of automations.yaml no longer matches the fix. Re-run the checks on the current text.` };
      }
      if (kind === " ") out.push(text);
      at += 1;
    }
    cursor = at;
  }
  out.push(...lines.slice(cursor));
  return { ok: true, text: out.join("\n") };
}

/** One parsed hunk with both header ranges, for line-numbering checks (Requirement 7.2). */
export interface ParsedHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  rows: Array<{ kind: " " | "+" | "-"; text: string }>;
}

/**
 * Strict reader for diffs in the F-13 format: both headers first, every hunk header with
 * explicit counts, every row prefixed by " ", "+" or "-". Throws on anything else so a
 * malformed diff fails the test that reads it.
 */
export function readHunks(diff: string): ParsedHunk[] {
  const lines = diff.split("\n");
  if (lines[0] !== "--- a/automations.yaml" || lines[1] !== "+++ b/automations.yaml") {
    throw new Error(`diff headers missing: ${JSON.stringify(lines.slice(0, 2))}`);
  }
  const hunks: ParsedHunk[] = [];
  for (const line of lines.slice(2)) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(line);
    if (header) {
      hunks.push({
        oldStart: Number(header[1]),
        oldCount: Number(header[2]),
        newStart: Number(header[3]),
        newCount: Number(header[4]),
        rows: [],
      });
      continue;
    }
    const current = hunks[hunks.length - 1];
    const kind = line[0];
    if (!current || (kind !== " " && kind !== "+" && kind !== "-")) {
      throw new Error(`unreadable diff row: ${JSON.stringify(line)}`);
    }
    current.rows.push({ kind, text: line.slice(1) });
  }
  return hunks;
}
