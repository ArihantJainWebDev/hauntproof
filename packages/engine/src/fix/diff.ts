/**
 * Unified line diff from Original_YAML to Patched_YAML (Requirement 7, F-13).
 *
 * Format:
 * - Headers `--- a/automations.yaml` and `+++ b/automations.yaml`.
 * - Hunk headers `@@ -<old start>,<old count> +<new start>,<new count> @@`, counts always written.
 * - 1-based line numbers: the `-` side counts Original_YAML lines, the `+` side Patched_YAML lines.
 * - 3 context lines; hunks whose context would touch or overlap are merged.
 * - No trailing newline after the last row, and no `\ No newline at end of file` marker.
 *
 * Lines are `text.split("\n")`, the same split `applyUnifiedDiff` in
 * `apps/web/src/features/fixes/applyDiff.ts` uses, so line N of the diff is line N of the
 * text in that split. When both texts end with "\n", the empty element after the final
 * newline is dropped from both sides; `applyUnifiedDiff` copies it from the source after the
 * last hunk. When only one text ends with "\n", that empty element stays and the change in
 * the final newline appears as an added or removed empty line, which `applyUnifiedDiff`
 * reproduces exactly.
 *
 * The diff is computed from the two texts (Requirement 7.3), so any reformatting by the YAML
 * serialiser shows up. Identical texts give the empty string: there are no hunks to show.
 *
 * Pure: no clock, no randomness, no I/O. Myers O(ND) diff, deterministic.
 */

export const DIFF_OLD_HEADER = "--- a/automations.yaml";
export const DIFF_NEW_HEADER = "+++ b/automations.yaml";
export const DIFF_CONTEXT_LINES = 3;

type OpKind = " " | "-" | "+";

interface Op {
  kind: OpKind;
  text: string;
}

function toLines(original: string, patched: string): [string[], string[]] {
  const a = original.split("\n");
  const b = patched.split("\n");
  if (original.endsWith("\n") && patched.endsWith("\n")) {
    a.pop();
    b.pop();
  }
  return [a, b];
}

/**
 * Myers shortest edit script. Each trace entry is the V array before step d,
 * restricted to diagonals k in [-d-1, d+1] (index k + d + 1), so memory is O(D²).
 */
function editScript(a: readonly string[], b: readonly string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];

  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }

  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const t = trace[d];
    const at = (k: number): number => t[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ kind: " ", text: a[x - 1] });
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) {
        ops.push({ kind: "+", text: b[y - 1] });
        y--;
      } else {
        ops.push({ kind: "-", text: a[x - 1] });
        x--;
      }
    }
  }
  return ops.reverse();
}

/** Hunk start per unified-diff convention: the first line, or the line before an empty range. */
function hunkStart(linesBefore: number, count: number): number {
  return count > 0 ? linesBefore + 1 : linesBefore;
}

/**
 * Unified diff from `original` to `patched` in the F-13 format, or "" when the texts are identical.
 */
export function computeDiff(original: string, patched: string): string {
  if (original === patched) return "";
  const [a, b] = toLines(original, patched);
  const ops = editScript(a, b);

  // Lines of each side consumed before op i.
  const oldBefore: number[] = [];
  const newBefore: number[] = [];
  const changes: number[] = [];
  let oldSeen = 0;
  let newSeen = 0;
  ops.forEach((op, i) => {
    oldBefore.push(oldSeen);
    newBefore.push(newSeen);
    if (op.kind !== "+") oldSeen++;
    if (op.kind !== "-") newSeen++;
    if (op.kind !== " ") changes.push(i);
  });
  if (changes.length === 0) return "";

  const out: string[] = [DIFF_OLD_HEADER, DIFF_NEW_HEADER];
  let c = 0;
  while (c < changes.length) {
    let last = changes[c];
    const first = last;
    c++;
    while (c < changes.length && changes[c] - last - 1 <= 2 * DIFF_CONTEXT_LINES) {
      last = changes[c];
      c++;
    }
    const lo = Math.max(0, first - DIFF_CONTEXT_LINES);
    const hi = Math.min(ops.length - 1, last + DIFF_CONTEXT_LINES);

    let oldCount = 0;
    let newCount = 0;
    const rows: string[] = [];
    for (let i = lo; i <= hi; i++) {
      const op = ops[i];
      if (op.kind !== "+") oldCount++;
      if (op.kind !== "-") newCount++;
      rows.push(op.kind + op.text);
    }
    out.push(
      `@@ -${hunkStart(oldBefore[lo], oldCount)},${oldCount} +${hunkStart(newBefore[lo], newCount)},${newCount} @@`,
      ...rows,
    );
  }
  return out.join("\n");
}
