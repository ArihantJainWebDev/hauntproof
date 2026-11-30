/**
 * Applies a unified diff (the `FixResult.diff` format) to the YAML text it was
 * computed from. Every context and removed line must match the source exactly;
 * otherwise nothing is applied and the reason names the first mismatching line.
 * Pure: no evaluation of the YAML, which stays text.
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
