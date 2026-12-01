/**
 * Property test for the key style of fix edits (task 5.4).
 *
 * Feature: fix-and-reverify, Property 3: Edits use the target's key style.
 * For any generated document on which a template applies, every key the edit writes uses
 * the target automation's existing style (`trigger`/`platform`/`service` for legacy,
 * `triggers`/`trigger`/`action` for modern), checked both on inserted keys and on the
 * appended motion-clear automation.
 *
 * **Validates: Requirements 6.3**
 *
 * `mode`, `above` and `for` are spelled the same in both styles, so "key style" is checked
 * on the style-specific keys: `triggers`/`trigger`, `conditions`/`condition` and
 * `actions`/`action` at automation level, `trigger`/`platform` inside a trigger item and
 * `action`/`service` inside an action item. For every applicable entry of every template
 * in TEMPLATE_ORDER:
 * - every automation of Original_YAML keeps its `detectKeyStyle` result in Patched_YAML;
 * - its style-specific keys in Patched_YAML are a subset of those in Original_YAML (the
 *   edit adds no style-specific key; removing an action item, as motion_clear_off does,
 *   is allowed);
 * - every style-specific key in it belongs to its style (no mixing);
 * - every automation that exists only in Patched_YAML (an appended motion-clear
 *   automation, task 12.4) has the style of the automation it was derived from (named by
 *   its id, `<source id>-motion-clear-off[-n]`) and only keys of that style. One proposal
 *   may patch several automations of different styles (F-10), so the source, not the
 *   proposal's first target, sets the expected style.
 *
 * Generator counts (target syntax per template) are logged for information only and never
 * asserted (Requirement 16.7).
 */
import fc from "fast-check";
import { isMap, isPair, isScalar } from "yaml";
import type { YAMLMap } from "yaml";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "../../src/explore/defaults";
import { proposeFixes } from "../../src/fix/propose";
import { TEMPLATE_ORDER } from "../../src/fix/templates/registry";
import type { FixInput, FixProposal } from "../../src/fix/types";
import { detectKeyStyle, listItems, loadEditable, locateAutomation } from "../../src/fix/yamlEdit";
import type { EditableYaml, KeyStyle, KeyStyleName } from "../../src/fix/yamlEdit";
import { parseAutomations } from "../../src/parse";
import { fcConfig } from "../helpers/fc";
import { fixScenarioArb, logCounts, tally } from "./arbitraries";
import type { FixScenario } from "./arbitraries";

const TAG =
  "Feature: fix-and-reverify, Property 3: Edits use the target's key style " +
  "(every key the edit writes uses the target automation's existing legacy or modern style)";

/** The style-specific keys of each level, per style. */
const STYLE_KEYS: Readonly<Record<KeyStyleName, { automation: string[]; triggerItem: string[]; actionItem: string[] }>> = {
  legacy: { automation: ["trigger", "condition", "action"], triggerItem: ["platform"], actionItem: ["service"] },
  modern: { automation: ["triggers", "conditions", "actions"], triggerItem: ["trigger"], actionItem: ["action"] },
};

const AUTOMATION_LEVEL = ["triggers", "trigger", "conditions", "condition", "actions", "action"];
const TRIGGER_ITEM_LEVEL = ["trigger", "platform"];
const ACTION_ITEM_LEVEL = ["action", "service"];

function keysOf(map: YAMLMap): string[] {
  return map.items.flatMap((p) => (isPair(p) && isScalar(p.key) && typeof p.key.value === "string" ? [p.key.value] : []));
}

/**
 * Every style-specific key of one automation mapping, as `<level>:<key>`. Items are read
 * through the automation's own triggers/actions key, as the editor and parser do.
 */
function styleKeysOf(map: YAMLMap, style: KeyStyle): Set<string> {
  const out = new Set<string>();
  for (const k of keysOf(map)) if (AUTOMATION_LEVEL.includes(k)) out.add(`automation:${k}`);
  for (const item of listItems(map, style.triggersKey)) {
    if (!isMap(item)) continue;
    for (const k of keysOf(item)) if (TRIGGER_ITEM_LEVEL.includes(k)) out.add(`trigger-item:${k}`);
  }
  for (const item of listItems(map, style.actionsKey)) {
    if (!isMap(item)) continue;
    for (const k of keysOf(item)) if (ACTION_ITEM_LEVEL.includes(k)) out.add(`action-item:${k}`);
  }
  return out;
}

/** Keys in `keys` that do not belong to `style`. */
function foreignKeys(keys: ReadonlySet<string>, style: KeyStyleName): string[] {
  const allowed = STYLE_KEYS[style];
  return [...keys].filter((entry) => {
    const [level, key] = entry.split(":") as [string, string];
    if (level === "automation") return !allowed.automation.includes(key);
    if (level === "trigger-item") return !allowed.triggerItem.includes(key);
    return !allowed.actionItem.includes(key);
  });
}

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

/** Checks Property 3 for one applicable proposal. */
function checkKeyStyle(original: EditableYaml, proposal: FixProposal): void {
  const patched = loadEditable(proposal.patchedYaml);
  const label = `${proposal.templateName} on ${proposal.target.automationId}`;

  const originalIds = new Set(original.automations.map((a) => a.automationId));
  for (const before of original.automations) {
    const after = locateAutomation(patched, before.automationId);
    expect(after, `${label}: automation ${before.automationId} is missing after patching`).toBeDefined();
    if (after === undefined) continue;

    const styleAfter = detectKeyStyle(after.map);
    expect(styleAfter, `${label}: key style of ${before.automationId} changed`).toEqual(before.style);

    const keysBefore = styleKeysOf(before.map, before.style);
    const keysAfter = styleKeysOf(after.map, styleAfter);
    const added = [...keysAfter].filter((k) => !keysBefore.has(k));
    expect(added, `${label}: style-specific keys added to ${before.automationId}`).toEqual([]);
    expect(foreignKeys(keysAfter, styleAfter.style), `${label}: mixed key style in ${before.automationId}`).toEqual([]);
  }

  // Automations that exist only after patching (the motion-clear automations, task 12.4).
  // One proposal may patch several automations and append one automation per patched
  // automation (F-10), so each appended automation is checked against the automation it
  // was derived from, named by its id `<source id>-motion-clear-off[-n]`.
  for (const appended of patched.automations.filter((a) => !originalIds.has(a.automationId))) {
    tally(counts, `${proposal.templateName}: appended id ${/-motion-clear-off-\d+$/.test(appended.automationId) ? "with -n suffix" : "plain"}`);
    const sourceId = sourceIdOf(appended.automationId, originalIds);
    expect(sourceId, `${label}: appended ${appended.automationId} does not name an Original_YAML automation`).toBeDefined();
    if (sourceId === undefined) continue;
    const source = locateAutomation(original, sourceId);
    expect(source, `${label}: source ${sourceId} not found in Original_YAML`).toBeDefined();
    if (source === undefined) continue;
    const style = detectKeyStyle(appended.map);
    expect(style.style, `${label}: appended ${appended.automationId} uses another style than its source ${sourceId}`).toBe(
      source.style.style,
    );
    const keys = styleKeysOf(appended.map, style);
    expect(foreignKeys(keys, source.style.style), `${label}: mixed key style in appended ${appended.automationId}`).toEqual(
      [],
    );
  }
}

const APPENDED_ID = /^(.+)-motion-clear-off(?:-(\d+))?$/;

/**
 * The Original_YAML automation an appended id was derived from: `<source>-motion-clear-off`
 * or `<source>-motion-clear-off-<n>` (Requirement 17.3), where `<source>` is an existing id.
 * Undefined when no such source exists.
 */
function sourceIdOf(appendedId: string, originalIds: ReadonlySet<string>): string | undefined {
  const m = APPENDED_ID.exec(appendedId);
  if (m === null) return undefined;
  const source = m[1]!;
  if (originalIds.has(source)) return source;
  // The suffix-free reading, e.g. `x-motion-clear-off-motion-clear-off` for source `x-motion-clear-off`.
  const plain = appendedId.slice(0, -"-motion-clear-off".length);
  return appendedId.endsWith("-motion-clear-off") && originalIds.has(plain) ? plain : undefined;
}

const counts: Record<string, number> = {};

afterAll(() => {
  logCounts("Property 3 template outcomes by target syntax", counts);
});

describe(TAG, () => {
  it("every applicable template edit keeps the key style of the automations it touches", () => {
    fc.assert(
      fc.property(fixScenarioArb(), (s) => {
        const result = proposeFixes(fixInputOf(s), TEMPLATE_ORDER);
        expect(result.ok, result.ok ? "" : JSON.stringify(result.error)).toBe(true);
        if (!result.ok) return;
        expect(result.entries.map((e) => e.templateName)).toEqual(TEMPLATE_ORDER.map((t) => t.name));

        const original = loadEditable(s.yaml);
        for (const entry of result.entries) {
          if (!entry.applicable) {
            tally(counts, `${entry.templateName}: not_applicable`);
            continue;
          }
          const target = locateAutomation(original, entry.target.automationId);
          tally(counts, `${entry.templateName}: ${target?.style.style ?? "unlocated"}`);
          const appended = entry.patchedIr.automations.length - s.doc.automations.length;
          if (appended > 0) tally(counts, `${entry.templateName}: appended ${appended > 1 ? "several" : "1"}`);
          checkKeyStyle(original, entry);
        }
      }),
      { ...fcConfig, numRuns: 200 },
    );
  });
});
