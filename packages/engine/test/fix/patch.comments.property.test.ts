/**
 * Property test for comment preservation (task 5.3).
 *
 * Feature: fix-and-reverify, Property 2: Comments survive patching.
 * For any generated document on which a template applies, every comment line present in
 * Original_YAML is present in Patched_YAML.
 *
 * **Validates: Requirements 6.2, 16.2**
 *
 * Comparison is by comment text (the content after `#`, trimmed), not by exact line: the
 * `yaml` serialiser may collapse the spaces before a trailing comment and may move an
 * end-of-file comment after a blank line, which changes the line but keeps the comment.
 * The generated comments are numbered (`# c<n> <word>`), so each one is identified by its
 * text. The test iterates TEMPLATE_ORDER, so a template appended later (task 12.4) is
 * covered without restructuring.
 *
 * Applicability counts are logged for information only and never asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { proposeFixes } from "../../src/fix/propose";
import { TEMPLATE_ORDER } from "../../src/fix/templates/registry";
import type { FixInput } from "../../src/fix/types";
import { parseAutomations } from "../../src/parse";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, logCounts, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 2: Comments survive patching " +
  "(every comment line present in Original_YAML is present in Patched_YAML)";

function fixInputOf(s: FixScenario): FixInput {
  return {
    finding: s.finding,
    findings: s.findings,
    ir: parseAutomations(s.yaml),
    yaml: s.yaml,
    monitors: s.monitors,
    layout: s.layout,
    budget: { ...DEFAULT_BUDGET },
    assumptions: s.assumptions,
  };
}

/** The text of a comment, without the leading `#` and surrounding spaces. */
function commentContent(comment: string): string {
  return comment.replace(/^\s*#/, "").trim();
}

/**
 * Every comment text in a YAML text: the part after a `#` that starts the line or follows
 * whitespace. Generated documents have no `#` inside scalars, so no quote tracking is needed.
 */
function commentsIn(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const match = /(?:^|\s)#(.*)$/.exec(line);
    if (match !== null) out.push(match[1]!.trim());
  }
  return out;
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 2 template outcomes", counts);
});

describe(TAG, () => {
  for (const template of TEMPLATE_ORDER) {
    it(`${template.name}: every Original_YAML comment appears in Patched_YAML`, () => {
      fc.assert(
        fc.property(fixScenarioArb(), (s) => {
          const expected = s.doc.comments.map(commentContent);
          // The generator's comment list matches the comments actually in the text.
          expect(commentsIn(s.yaml)).toEqual(expected);

          const result = proposeFixes(fixInputOf(s), [template]);
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          expect(result.entries).toHaveLength(1);
          const entry = result.entries[0]!;
          if (!entry.applicable) {
            tally(counts, `${template.name}: not_applicable`);
            return;
          }
          tally(counts, `${template.name}: applicable${expected.length > 0 ? " with comments" : " without comments"}`);

          const patched = new Set(commentsIn(entry.patchedYaml));
          for (const comment of expected) {
            expect(patched.has(comment), `comment "# ${comment}" missing from Patched_YAML`).toBe(true);
          }
        }),
        { ...fcConfig, numRuns: 200 },
      );
    });
  }
});
