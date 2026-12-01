/**
 * bugfix: parseUnifiedDiff treated any `--- ` or `+++ ` line as a file header, even inside
 * a hunk. There it is a removed line whose text starts with `-- ` or an added line whose
 * text starts with `++ `, so the row was dropped from the diff view and the line numbers
 * after it shifted. Headers are only recognised before the first `@@`.
 */
import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/features/fixes/diff";
import { applyUnifiedDiff } from "../src/features/fixes/applyDiff";
import { assertProperty, fc } from "./helpers/fc";
describe("bugfix: diff headers only before the first hunk", () => {
  const diff = ["--- a/automations.yaml", "+++ b/automations.yaml", "@@ -1,3 +1,3 @@", " keep: 1", "--- old", "+++ new", " keep: 2"].join("\n");
  it("keeps `--- ` and `+++ ` rows inside a hunk as removed and added lines", () => {
    expect(parseUnifiedDiff(diff).map((r) => [r.kind, r.oldLine, r.newLine, r.text])).toEqual([
      ["file", null, null, "--- a/automations.yaml"],
      ["file", null, null, "+++ b/automations.yaml"],
      ["hunk", null, null, "@@ -1,3 +1,3 @@"],
      ["context", 1, 1, "keep: 1"],
      ["remove", 2, null, "-- old"],
      ["add", null, 2, "++ new"],
      ["context", 3, 3, "keep: 2"],
    ]);
  });
  it("agrees with applyUnifiedDiff on the same diff", () => {
    expect(applyUnifiedDiff("keep: 1\n-- old\nkeep: 2", diff)).toEqual({ ok: true, text: "keep: 1\n++ new\nkeep: 2" });
  });
  it("property: every hunk line becomes exactly one row, whatever its text starts with", () => {
    const body = fc.array(fc.tuple(fc.constantFrom(" ", "-", "+"), fc.stringMatching(/^[-+ a-z:]{0,12}$/)), { minLength: 1, maxLength: 12 });
    assertProperty(fc.property(body, (lines) => {
      const text = ["--- a/automations.yaml", "+++ b/automations.yaml", "@@ -1,1 +1,1 @@", ...lines.map(([k, t]) => k + t)].join("\n");
      const rows = parseUnifiedDiff(text).filter((r) => r.kind !== "file" && r.kind !== "hunk");
      expect(rows.map((r) => r.kind)).toEqual(lines.map(([k]) => (k === " " ? "context" : k === "-" ? "remove" : "add")));
    }));
  });
});
