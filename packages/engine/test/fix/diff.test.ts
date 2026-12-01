import { describe, expect, it } from "vitest";
import { computeDiff, DIFF_CONTEXT_LINES, DIFF_NEW_HEADER, DIFF_OLD_HEADER } from "../../src/fix/diff";
import { applyUnifiedDiff, readHunks } from "./applyUnifiedDiff";

// Unit tests for computeDiff (task 2.6, Requirements 7.1 to 7.4).

const HEADERS = [DIFF_OLD_HEADER, DIFF_NEW_HEADER];

/** "l1\nl2\n...\nl<n>\n" */
function numbered(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `l${i + 1}`);
}
function text(lines: string[]): string {
  return lines.map((l) => `${l}\n`).join("");
}

/**
 * Checks Requirement 7.2 and the context limit for one diff: every "-" or context row equals
 * the original line at its "-" side number, every "+" or context row equals the patched line
 * at its "+" side number, header counts match the rows, and each hunk has at most
 * DIFF_CONTEXT_LINES context rows at each edge.
 */
function expectNumbering(original: string, patched: string, diff: string): void {
  const oldLines = original.split("\n");
  const newLines = patched.split("\n");
  for (const hunk of readHunks(diff)) {
    let oldAt = hunk.oldStart;
    let newAt = hunk.newStart;
    let oldCount = 0;
    let newCount = 0;
    for (const row of hunk.rows) {
      if (row.kind !== "+") {
        expect(oldLines[oldAt - 1]).toBe(row.text);
        oldAt++;
        oldCount++;
      }
      if (row.kind !== "-") {
        expect(newLines[newAt - 1]).toBe(row.text);
        newAt++;
        newCount++;
      }
    }
    expect(oldCount).toBe(hunk.oldCount);
    expect(newCount).toBe(hunk.newCount);
    const leading = hunk.rows.findIndex((r) => r.kind !== " ");
    const trailing = [...hunk.rows].reverse().findIndex((r) => r.kind !== " ");
    expect(leading).toBeGreaterThanOrEqual(0);
    expect(leading).toBeLessThanOrEqual(DIFF_CONTEXT_LINES);
    expect(trailing).toBeLessThanOrEqual(DIFF_CONTEXT_LINES);
  }
}

function expectRoundTrip(original: string, patched: string, diff: string): void {
  expect(applyUnifiedDiff(original, diff)).toEqual({ ok: true, text: patched });
}

describe("computeDiff", () => {
  it("exports the F-13 headers and 3 context lines", () => {
    expect(DIFF_OLD_HEADER).toBe("--- a/automations.yaml");
    expect(DIFF_NEW_HEADER).toBe("+++ b/automations.yaml");
    expect(DIFF_CONTEXT_LINES).toBe(3);
  });

  it("returns the empty string for identical texts", () => {
    expect(computeDiff("", "")).toBe("");
    const same = text(numbered(5));
    expect(computeDiff(same, same)).toBe("");
  });

  it("shows a single-line change with 3 context lines on each side", () => {
    const original = text(numbered(9));
    const patchedLines = numbered(9);
    patchedLines[4] = "X5";
    const patched = text(patchedLines);
    const diff = computeDiff(original, patched);
    expect(diff).toBe(
      [...HEADERS, "@@ -2,7 +2,7 @@", " l2", " l3", " l4", "-l5", "+X5", " l6", " l7", " l8"].join("\n"),
    );
    expectNumbering(original, patched, diff);
    expectRoundTrip(original, patched, diff);
  });

  it("shows an insertion at the start of the file", () => {
    const original = text(numbered(5));
    const patched = text(["new", ...numbered(5)]);
    const diff = computeDiff(original, patched);
    expect(diff).toBe([...HEADERS, "@@ -1,3 +1,4 @@", "+new", " l1", " l2", " l3"].join("\n"));
    expectNumbering(original, patched, diff);
    expectRoundTrip(original, patched, diff);
  });

  it("shows a deletion at the end of the file", () => {
    const original = text(numbered(5));
    const patched = text(numbered(4));
    const diff = computeDiff(original, patched);
    expect(diff).toBe([...HEADERS, "@@ -2,4 +2,3 @@", " l2", " l3", " l4", "-l5"].join("\n"));
    expectNumbering(original, patched, diff);
    expectRoundTrip(original, patched, diff);
  });

  it("merges two changes whose context overlaps into one hunk", () => {
    // Changes at lines 3 and 7: 3 unchanged lines between them, so the contexts overlap.
    const original = text(numbered(10));
    const patchedLines = numbered(10);
    patchedLines[2] = "X3";
    patchedLines[6] = "X7";
    const patched = text(patchedLines);
    const diff = computeDiff(original, patched);
    expect(diff).toBe(
      [
        ...HEADERS,
        "@@ -1,10 +1,10 @@",
        " l1",
        " l2",
        "-l3",
        "+X3",
        " l4",
        " l5",
        " l6",
        "-l7",
        "+X7",
        " l8",
        " l9",
        " l10",
      ].join("\n"),
    );
    expectNumbering(original, patched, diff);
    expectRoundTrip(original, patched, diff);
  });

  it("merges changes separated by exactly 6 unchanged lines (contexts touch)", () => {
    const original = text(numbered(12));
    const patchedLines = numbered(12);
    patchedLines[1] = "X2";
    patchedLines[8] = "X9";
    const patched = text(patchedLines);
    const diff = computeDiff(original, patched);
    const hunks = readHunks(diff);
    expect(hunks).toHaveLength(1);
    expect(diff.split("\n")[2]).toBe("@@ -1,12 +1,12 @@");
    expectNumbering(original, patched, diff);
    expectRoundTrip(original, patched, diff);
  });

  it("keeps changes separated by 7 unchanged lines in two hunks", () => {
    const original = text(numbered(20));
    const patchedLines = numbered(20);
    patchedLines[1] = "X2";
    patchedLines[9] = "X10";
    const patched = text(patchedLines);
    const diff = computeDiff(original, patched);
    expect(diff).toBe(
      [
        ...HEADERS,
        "@@ -1,5 +1,5 @@",
        " l1",
        "-l2",
        "+X2",
        " l3",
        " l4",
        " l5",
        "@@ -7,7 +7,7 @@",
        " l7",
        " l8",
        " l9",
        "-l10",
        "+X10",
        " l11",
        " l12",
        " l13",
      ].join("\n"),
    );
    expectNumbering(original, patched, diff);
    expectRoundTrip(original, patched, diff);
  });

  it("shows an added or removed final newline as an empty line and round-trips it", () => {
    const withoutNewline = "a\nb";
    const withNewline = "a\nb\n";

    const added = computeDiff(withoutNewline, withNewline);
    expect(added).toBe([...HEADERS, "@@ -1,2 +1,3 @@", " a", " b", "+"].join("\n"));
    expect(added).not.toContain("\\ No newline");
    expectNumbering(withoutNewline, withNewline, added);
    expectRoundTrip(withoutNewline, withNewline, added);

    const removed = computeDiff(withNewline, withoutNewline);
    expect(removed).toBe([...HEADERS, "@@ -1,3 +1,2 @@", " a", " b", "-"].join("\n"));
    expectNumbering(withNewline, withoutNewline, removed);
    expectRoundTrip(withNewline, withoutNewline, removed);
  });

  it("round-trips a YAML edit that inserts a key and keeps comments as context", () => {
    const original = [
      "# living room",
      "- id: lux_off",
      "  alias: Too bright",
      "  trigger:",
      "    - platform: numeric_state",
      "      entity_id: sensor.living_room_lux",
      "      above: 300",
      "  action:",
      "    - service: light.turn_off",
      "      target:",
      "        entity_id: light.living_room",
      "",
    ].join("\n");
    const patched = original
      .replace("      above: 300\n", "      above: 300\n      for: \"00:01:00\"\n")
      .replace("- id: lux_off\n", "- id: lux_off\n  mode: restart\n");
    const diff = computeDiff(original, patched);
    expect(diff.startsWith(`${DIFF_OLD_HEADER}\n${DIFF_NEW_HEADER}\n@@ `)).toBe(true);
    expect(diff).toContain("+  mode: restart");
    expect(diff).toContain('+      for: "00:01:00"');
    // Pure insertions: no row after the headers removes a line.
    expect(diff.split("\n").slice(2).filter((row) => row.startsWith("-"))).toEqual([]);
    expectNumbering(original, patched, diff);
    expectRoundTrip(original, patched, diff);
  });

  it("is deterministic", () => {
    const original = text(numbered(15));
    const patched = text(["head", ...numbered(15).filter((_, i) => i !== 7), "tail"]);
    expect(computeDiff(original, patched)).toBe(computeDiff(original, patched));
    expectRoundTrip(original, patched, computeDiff(original, patched));
  });
});
