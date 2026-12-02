import fc from "fast-check";
import { LineCounter, parseDocument } from "yaml";
import { describe, expect, it } from "vitest";
import { parseAutomations } from "../../src/parse";
import { classifyEnabled, type EnabledValue } from "../../src/parse/enabled";
import type { Diagnostic, Stub } from "../../src/types";
import { fcConfig } from "../helpers/fc";

// Feature: trigger-unmodelled-keys, Property 2: Preservation
// **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.13, 3.14, 3.15, 3.16, 3.17, 3.18, 3.21**
//
// Inputs outside the bug condition parse identically: inserting neutral keys (`id`, `alias`,
// `variables`, `note` on triggers; `alias`, `note` on conditions), a true-like `enabled`, and
// any `match` value on `state` conditions gives the same IR, coverage and diagnostics as the
// same automation without them (ranges removed). On a condition step inside `actions:` the
// inserted `enabled` may take any value. On the unfixed parser this holds because the keys
// are dropped; after the fix it must hold because they are accepted.

// ---------------------------------------------------------------------------
// Rendering model: a flow mapping with core pairs and extra pairs inserted at positions.
// ---------------------------------------------------------------------------

type Syntax = "legacy" | "modern";
type Val = string | { seq: YNode[] };
type Pair = [string, Val];
interface YNode {
  core: Pair[];
  /** The keys under test. Rendered only when `withExtras` is set. */
  extras: Array<[string, string]>;
  /** Insertion index of each extra, applied in order and clamped to the current length. */
  at: number[];
}
interface Auto {
  mode?: string;
  triggers: YNode[];
  conditions: YNode[];
  actions: YNode[];
}

/** Placeholders for the keys that differ between legacy and modern syntax. */
const TYPE_KEY = "$T";
const SERVICE_KEY = "$S";

function renderKey(k: string, s: Syntax): string {
  if (k === TYPE_KEY) return s === "modern" ? "trigger" : "platform";
  if (k === SERVICE_KEY) return s === "modern" ? "action" : "service";
  return k;
}

function renderNode(n: YNode, s: Syntax, withExtras: boolean): string {
  const pairs: Pair[] = [...n.core];
  if (withExtras) n.extras.forEach((e, i) => pairs.splice(Math.min(n.at[i] ?? 0, pairs.length), 0, e));
  const val = (v: Val): string =>
    typeof v === "string" ? v : `[${v.seq.map((c) => renderNode(c, s, withExtras)).join(", ")}]`;
  return `{${pairs.map(([k, v]) => `${renderKey(k, s)}: ${val(v)}`).join(", ")}}`;
}

function renderAuto(a: Auto, s: Syntax, withExtras: boolean): string {
  const m = s === "modern";
  const list = (xs: YNode[]): string => `[${xs.map((x) => renderNode(x, s, withExtras)).join(", ")}]`;
  const lines = ["- id: p"];
  if (a.mode !== undefined) lines.push(`  mode: ${a.mode}`);
  lines.push(`  ${m ? "triggers" : "trigger"}: ${list(a.triggers)}`);
  if (a.conditions.length > 0) lines.push(`  ${m ? "conditions" : "condition"}: ${list(a.conditions)}`);
  lines.push(`  ${m ? "actions" : "action"}: ${list(a.actions)}`);
  return `${lines.join("\n")}\n`;
}

/** Number of inserted Stub values (each adds one "value stubbed" diagnostic). */
function insertedStubs(nodes: readonly YNode[]): number {
  let n = 0;
  for (const node of nodes) {
    n += node.extras.filter(([, v]) => v.startsWith("!")).length;
    for (const [, v] of node.core) if (typeof v !== "string") n += insertedStubs(v.seq);
  }
  return n;
}

const fixed = (...core: Pair[]): YNode => ({ core, extras: [], at: [] });

// ---------------------------------------------------------------------------
// Generators (Sections B to E of the baseline).
// ---------------------------------------------------------------------------

type Pool = ReadonlyArray<readonly [string, fc.Arbitrary<string>]>;

/** Draws a subset of `pool` (keys not already in the core) and an insertion position for each. */
function withExtras(core: fc.Arbitrary<Pair[]>, pool: Pool): fc.Arbitrary<YNode> {
  return core.chain((c) => {
    const free = pool.filter(([k]) => !c.some(([ck]) => ck === k));
    const options = free.map(([k, v]) => fc.option(v.map((x): [string, string] => [k, x]), { nil: undefined }));
    return fc.tuple(...options).chain((opts) => {
      const extras = opts.filter((e): e is [string, string] => e !== undefined);
      return fc
        .array(fc.nat({ max: c.length + extras.length }), { minLength: extras.length, maxLength: extras.length })
        .map((at): YNode => ({ core: c, extras, at }));
    });
  });
}

const kv = (k: string, v: Val | undefined): Pair | undefined => (v === undefined ? undefined : [k, v]);
const pairs = (...xs: Array<Pair | undefined>): Pair[] => xs.filter((p): p is Pair => p !== undefined);
const opt = <T>(a: fc.Arbitrary<T>): fc.Arbitrary<T | undefined> => fc.option(a, { nil: undefined });
const q = (v: unknown): string => JSON.stringify(v);

const name = fc.stringMatching(/^[a-z][a-z0-9_]{0,6}$/);
const entity = (domains: string[]) => fc.tuple(fc.constantFrom(...domains), name).map(([d, n]) => `${d}.${n}`);
const SENSING = ["binary_sensor", "sensor", "input_boolean", "light", "switch"];
const entityRef = fc.oneof(entity(SENSING).map(q), fc.uniqueArray(entity(SENSING), { minLength: 1, maxLength: 3 }).map(q));
const stateRef = fc.oneof(name.map(q), fc.uniqueArray(name, { minLength: 1, maxLength: 3 }).map(q));
const num = fc.integer({ min: -500, max: 500 }).map(String);
const duration = fc.constantFrom("5", '"00:00:05"', "{seconds: 30}", '"00:02:00"');
const trueLike = fc.constantFrom("true", '"on"', '" Yes"', "1", ".nan");
const matchValue = fc.constantFrom("all", "ALL", "All", "any", "ANY", '" all"', "1", "true", "null", "[all]", "{a: 1}", "!secret m");
const stepEnabled = fc.constantFrom("false", "true", `"{{ is_state('input_boolean.guest', 'on') }}"`, "!secret flag");

const TRIGGER_POOL: Pool = [
  ["id", name.map(q)],
  ["alias", name.map(q)],
  ["variables", fc.constant("{x: 1}")],
  ["note", name.map(q)],
  ["enabled", trueLike],
];
const CONDITION_POOL: Pool = [
  ["alias", name.map(q)],
  ["note", name.map(q)],
  ["enabled", trueLike],
];
const STATE_CONDITION_POOL: Pool = [...CONDITION_POOL, ["match", matchValue]];
const ACTION_POOL: Pool = [["enabled", trueLike]];
const STEP_POOL: Pool = [["enabled", stepEnabled]];

const stateTrigger = withExtras(
  fc
    .tuple(entityRef, opt(stateRef), opt(stateRef), opt(duration))
    .map(([e, from, to, f]) => pairs([TYPE_KEY, "state"], ["entity_id", e], kv("from", from), kv("to", to), kv("for", f))),
  TRIGGER_POOL,
);
const numericTrigger = withExtras(
  fc
    .tuple(entityRef, opt(num), opt(num), opt(duration))
    .map(([e, a, b, f]) =>
      pairs([TYPE_KEY, "numeric_state"], ["entity_id", e], kv("above", a), kv("below", b), kv("for", f)),
    ),
  TRIGGER_POOL,
);
const triggerArb = fc.oneof(stateTrigger, numericTrigger);

const stateCondition = withExtras(
  fc.tuple(entityRef, stateRef).map(([e, s]) => pairs(["condition", "state"], ["entity_id", e], ["state", s])),
  STATE_CONDITION_POOL,
);
const numericCondition = withExtras(
  fc
    .tuple(entityRef, opt(num), opt(num))
    .filter(([, a, b]) => a !== undefined || b !== undefined)
    .map(([e, a, b]) => pairs(["condition", "numeric_state"], ["entity_id", e], kv("above", a), kv("below", b))),
  CONDITION_POOL,
);
const conditionArb: fc.Arbitrary<YNode> = fc.letrec<{ cond: YNode }>((tie) => ({
  cond: fc.oneof(
    { maxDepth: 3, depthSize: "small", withCrossShrink: true },
    stateCondition,
    numericCondition,
    withExtras(
      fc
        .tuple(fc.constantFrom("and", "or", "not"), fc.array(tie("cond"), { minLength: 1, maxLength: 3 }))
        .map(([k, cs]) => pairs(["condition", k], ["conditions", { seq: cs }])),
      CONDITION_POOL,
    ),
  ),
})).cond;

const serviceAction = withExtras(
  fc
    .tuple(
      fc.oneof(
        fc.tuple(fc.constantFrom("light", "switch", "input_boolean"), fc.constantFrom("turn_on", "turn_off", "toggle")),
        fc.tuple(fc.constant("lock"), fc.constantFrom("lock", "unlock")),
      ),
      fc.uniqueArray(name, { minLength: 1, maxLength: 3 }),
      fc.boolean(),
    )
    .map(([[d, s], names, nested]) => {
      const ids = q(names.map((n) => `${d}.${n}`));
      return pairs([SERVICE_KEY, `${d}.${s}`], nested ? ["target", `{entity_id: ${ids}}`] : ["entity_id", ids]);
    }),
  ACTION_POOL,
);
const delayAction = withExtras(duration.map((d) => pairs(["delay", d])), ACTION_POOL);
const actionArb = fc.oneof(serviceAction, delayAction);

/** Section B: clean automations with neutral keys, true-like `enabled` and `match` values. */
const cleanAutomation: fc.Arbitrary<Auto> = fc.record(
  {
    mode: fc.constantFrom("single", "restart"),
    triggers: fc.array(triggerArb, { minLength: 1, maxLength: 3 }),
    conditions: fc.array(conditionArb, { maxLength: 3 }),
    actions: fc.array(actionArb, { minLength: 1, maxLength: 3 }),
  },
  { requiredKeys: ["triggers", "conditions", "actions"] },
);

const STATE_M = '{condition: state, entity_id: binary_sensor.m, state: "on"}';

/** Section C: constructs the unfixed parser already makes Opaque (or warns about), carrying offending keys. */
const C_TRIGGERS: Pair[][] = [
  [[TYPE_KEY, "template"], ["value_template", '"{{ true }}"'], ["attribute", '"battery"']],
  [[TYPE_KEY, "state"], ["to", '"on"'], ["not_from", '"off"']],
  [[TYPE_KEY, "state"], ["entity_id", "binary_sensor.m"], ["from", "{a: 1}"], ["enabled", "false"]],
  [[TYPE_KEY, "numeric_state"], ["entity_id", "sensor.t"], ["above", "hot"], ["value_template", '"{{ 1 }}"']],
  [[TYPE_KEY, "state"], ["entity_id", "!secret e"], ["options", "{x: 1}"]],
  [["trigger", "state"], ["platform", "state"], ["entity_id", "binary_sensor.m"], ["to", '"on"']],
];
const C_ACTIONS: Pair[][] = [
  [["choose", "[]"], ["enabled", "false"]],
  [["delay", '"{{ d }}"'], ["enabled", "false"]],
  [[SERVICE_KEY, "notify.phone"], ["enabled", "false"]],
  [[SERVICE_KEY, "light.turn_on"], ["entity_id", "!secret e"], ["enabled", "false"]],
];
const C_CONDITION_BASES: Array<{ core: Pair[]; state: boolean }> = [
  { core: [["condition", "template"], ["value_template", '"{{ true }}"']], state: false },
  { core: [["condition", "state"], ["entity_id", "binary_sensor.m"], ["attribute", "a"], ["state", '"on"']], state: true },
  { core: [["condition", "and"]], state: false },
  { core: [["condition", "!secret c"]], state: false },
  { core: [["and", `[${STATE_M}]`]], state: false },
];
const C_CONDITIONS: Array<{ core: Pair[]; state: boolean }> = [
  ...(["enabled: false", "foo: 1", "match: any"] as const).flatMap((x) => {
    const [k, v] = x.split(": ") as [string, string];
    return C_CONDITION_BASES.map((b) => ({ core: [...b.core, [k, v] as Pair], state: b.state }));
  }),
  { core: [["condition", "state"], ["state", '"on"'], ["id", "x"]], state: true },
  { core: [["condition", "numeric_state"], ["entity_id", "sensor.t"], ["for", "5"]], state: false },
];

type Section = "triggers" | "conditions" | "actions";

/** Inserts `node` into `section` of a clean automation at a drawn position. */
function embed(section: Section, node: fc.Arbitrary<YNode>): fc.Arbitrary<Auto> {
  return fc.tuple(cleanAutomation, node, fc.nat()).map(([a, n, i]) => {
    const list = [...a[section]];
    list.splice(i % (list.length + 1), 0, n);
    return { ...a, [section]: list };
  });
}

const sectionC: fc.Arbitrary<Auto> = fc.oneof(
  embed("triggers", fc.constantFrom(...C_TRIGGERS).chain((c) => withExtras(fc.constant(c), TRIGGER_POOL))),
  embed("actions", fc.constantFrom(...C_ACTIONS).chain((c) => withExtras(fc.constant(c), [...ACTION_POOL, ["alias", name.map(q)]]))),
  embed(
    "conditions",
    fc
      .constantFrom(...C_CONDITIONS)
      .chain((c) => withExtras(fc.constant(c.core), c.state ? STATE_CONDITION_POOL : CONDITION_POOL)),
  ),
);

/** Section D: a condition step inside `actions:`, with any `enabled` value at a drawn position. */
const STEP_KINDS: Pair[][] = [
  [["condition", "state"], ["entity_id", "binary_sensor.m"], ["state", '"on"']],
  [["and", `[${STATE_M}]`]],
  [["or", `[${STATE_M}]`]],
  [["not", `[${STATE_M}]`]],
];
const sectionD: fc.Arbitrary<Auto> = embed(
  "actions",
  fc.constantFrom(...STEP_KINDS).chain((c) => withExtras(fc.constant(c), STEP_POOL)),
);

/** Section E: `state` conditions (single entity or list, top level or nested in `and`) with `match`, and the five types with `alias` and `note`. */
const eStateLeaf = fc
  .tuple(fc.constantFrom("binary_sensor.a", "[binary_sensor.a, binary_sensor.b]"), fc.constantFrom("all", "ALL", "All", "any", "ANY", '" all"', "1", "[all]", "!secret m"))
  .map(([ids, m]): YNode => ({
    core: [["condition", "state"], ["entity_id", ids], ["state", '"on"']],
    extras: [["match", m]],
    at: [3],
  }));
const eNamed: fc.Arbitrary<YNode> = withExtras(
  fc.constantFrom<Pair[]>(
    [["condition", "state"], ["entity_id", "binary_sensor.m"], ["state", '"on"']],
    [["condition", "numeric_state"], ["entity_id", "sensor.t"], ["above", "5"]],
    ...["and", "or", "not"].map((k): Pair[] => [["condition", k], ["conditions", { seq: [fixed(["condition", "state"], ["entity_id", "binary_sensor.m"], ["state", '"on"'])] }]]),
  ),
  [["alias", name.map(q)], ["note", name.map(q)]],
);
const sectionE: fc.Arbitrary<Auto> = embed(
  "conditions",
  fc.oneof(
    eStateLeaf,
    eStateLeaf.map((leaf) => fixed(["condition", "and"], ["conditions", { seq: [leaf] }])),
    eNamed,
  ),
);

// ---------------------------------------------------------------------------
// Comparison.
// ---------------------------------------------------------------------------

/** Remove every `range` property, recursively (as in legacyModern.property.test.ts). */
function stripRanges(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripRanges);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k !== "range") out[k] = stripRanges(v);
    }
    return out;
  }
  return value;
}

const STUBBED = /^!\S+ value stubbed: /;

/** Removes `n` "value stubbed" diagnostics (the ones the inserted Stub values add). */
function withoutInsertedStubs(diagnostics: readonly Diagnostic[], n: number): Diagnostic[] {
  const out = [...diagnostics];
  for (let k = 0; k < n; k += 1) {
    const i = out.findIndex((d) => STUBBED.test(d.message));
    expect(i).toBeGreaterThanOrEqual(0);
    out.splice(i, 1);
  }
  return out;
}

function expectPreserved(a: Auto, syntax: Syntax): void {
  const withKeys = parseAutomations(renderAuto(a, syntax, true));
  const twin = parseAutomations(renderAuto(a, syntax, false));
  expect(twin.automations).toHaveLength(1);
  expect(stripRanges(withKeys.automations)).toEqual(stripRanges(twin.automations));
  expect(stripRanges(withKeys.coverage)).toEqual(stripRanges(twin.coverage));
  const stubs = insertedStubs([...a.triggers, ...a.conditions, ...a.actions]);
  expect(stripRanges(withoutInsertedStubs(withKeys.diagnostics, stubs))).toEqual(stripRanges(twin.diagnostics));
}

const syntaxArb = fc.constantFrom<Syntax>("legacy", "modern");

const CASES: Array<[string, fc.Arbitrary<Auto>, number]> = [
  ["Section B: clean automations", cleanAutomation, 2026120201],
  ["Section C: already-Opaque constructs carrying offending keys", sectionC, 2026120202],
  ["Section D: condition steps inside actions with any enabled value", sectionD, 2026120203],
  ["Section E: match and neutral condition keys", sectionE, 2026120204],
];

describe("Property 2: preservation", () => {
  it.each(CASES)("%s: neutral keys, true-like enabled and match leave the parse unchanged", (_label, arb, seed) => {
    console.info(`Property 2 (${_label}): fast-check seed ${seed}`);
    fc.assert(
      fc.property(arb, syntaxArb, (a, syntax) => expectPreserved(a, syntax)),
      { ...fcConfig, seed },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 1: fix checking, trigger keys.
// ---------------------------------------------------------------------------

// Feature: trigger-unmodelled-keys, Property 1: Bug Condition
// **Validates: Requirements 2.1, 2.2, 2.3, 2.6, 2.7, 2.8, 2.9**
//
// A modelled `state` or `numeric_state` trigger with 1 to 3 offending keys (named keys,
// unknown keys and a non-true-like `enabled`, at least one of them named or unknown) inserted
// at drawn positions among neutral keys becomes one Opaque trigger. Its reason comes from the
// first offending key in document order, its range is the trigger item's range, it adds
// exactly one CoverageItem over its twin, it counts as unsupported, and the diagnostics equal
// the twin's (ranges removed). The twin is the same automation without the offending keys and
// without `enabled`. Every case is in the bug condition by construction: the core keys are
// modelled values only (valid entity ids, string `from`/`to`, number `above`/`below`, fixed
// durations), so the twin's trigger is modelled.

type Style = "block" | "flow";
type ReasonKind = "named" | "unknown" | "enabled-off" | "enabled-other";
interface Entry {
  key: string;
  value: string;
  /** Removed in the twin (offending keys and every `enabled`). */
  erase: boolean;
  /** Set for offending keys: the reason this key gives when it is the first offending key. */
  reason?: string;
  reasonKind?: ReasonKind;
}
interface TriggerCase {
  type: "state" | "numeric_state";
  /** Pairs of the trigger under test, in document order. */
  entries: Entry[];
  /** Clean triggers around it (rendered identically in both parses). */
  others: Pair[][];
  /** Position of the trigger under test among the triggers. */
  index: number;
}

const ANCHOR = "a1";
const keep = (key: string, value: string): Entry => ({ key, value, erase: false });

const ENABLED_OFF = fc.constantFrom("false", "0", '"off"', "-0.0", '"NO"', '" Disable"');
const ENABLED_OTHER = fc.constantFrom("null", '""', '"maybe"', '"2"', '"{{ x }}"', "[true]", "{a: 1}");

const NAMED_VALUES: Record<string, fc.Arbitrary<string>> = {
  attribute: name.map(q),
  not_from: name.map(q),
  not_to: name.map(q),
  options: fc.constant("{x: 1}"),
  value_template: fc.constant('"{{ state.attributes.t }}"'),
};
const NAMED_KEYS = { state: ["attribute", "not_from", "not_to", "options"], numeric_state: ["attribute", "value_template", "options"] } as const;
const INT_KEY = "$INT";
const UNKNOWN_KEYS = {
  state: ["fro", "match", "above", "below", "value_template", "<<", INT_KEY],
  numeric_state: ["fro", "match", "from", "to", "not_from", "not_to", "<<", INT_KEY],
} as const;
const UNKNOWN_VALUES: Record<string, fc.Arbitrary<string>> = {
  fro: name.map(q),
  match: fc.constantFrom("any", "all"),
  above: num,
  below: num,
  from: name.map(q),
  to: name.map(q),
  not_from: name.map(q),
  not_to: name.map(q),
  value_template: fc.constant('"{{ 1 }}"'),
  "<<": fc.constant(`*${ANCHOR}`),
  [INT_KEY]: name.map(q),
};

/** One named or unknown offending key for `type`, with its value and reason. */
function offendingEntry(type: TriggerCase["type"], key: string): fc.Arbitrary<Entry> {
  if ((NAMED_KEYS[type] as readonly string[]).includes(key)) {
    return NAMED_VALUES[key]!.map((value) => ({
      key,
      value,
      erase: true,
      reason: `${type} trigger with ${key}`,
      reasonKind: "named",
    }));
  }
  const keyArb = key === INT_KEY ? fc.nat({ max: 99 }).map(String) : fc.constant(key);
  return fc.tuple(keyArb, UNKNOWN_VALUES[key]!).map(([k, value]) => ({
    key: k,
    value,
    erase: true,
    reason: `${type} trigger with unknown key: ${k}`,
    reasonKind: "unknown",
  }));
}

const offendingEnabled: fc.Arbitrary<Entry> = fc.oneof(
  ENABLED_OFF.map((value): Entry => ({ key: "enabled", value, erase: true, reason: "trigger disabled (enabled: false)", reasonKind: "enabled-off" })),
  ENABLED_OTHER.map((value): Entry => ({ key: "enabled", value, erase: true, reason: "trigger with non-boolean enabled", reasonKind: "enabled-other" })),
);

const NEUTRAL_POOL: Pool = [
  ["id", name.map(q)],
  ["alias", name.map(q)],
  ["variables", fc.constant("{x: 1}")],
  ["note", name.map(q)],
];

/** Modelled core pairs: type key, entity_id, `from`/`to` or at least one bound, optional `for`. */
const stateCore = fc
  .tuple(entityRef, opt(stateRef), opt(stateRef), opt(duration))
  .map(([e, from, to, f]) => pairs([TYPE_KEY, "state"], ["entity_id", e], kv("from", from), kv("to", to), kv("for", f)));
const numericCore = fc
  .tuple(entityRef, opt(num), opt(num), opt(duration))
  .filter(([, a, b]) => a !== undefined || b !== undefined)
  .map(([e, a, b, f]) => pairs([TYPE_KEY, "numeric_state"], ["entity_id", e], kv("above", a), kv("below", b), kv("for", f)));

function insertAt<T>(base: T[], items: T[], at: number[]): T[] {
  const out = [...base];
  items.forEach((x, i) => out.splice(Math.min(at[i] ?? 0, out.length), 0, x));
  return out;
}

function offendingTrigger(type: TriggerCase["type"]): fc.Arbitrary<Entry[]> {
  const core = type === "state" ? stateCore : numericCore;
  const keys = [...NAMED_KEYS[type], ...UNKNOWN_KEYS[type]];
  return fc
    .tuple(core, fc.shuffledSubarray(keys, { minLength: 1, maxLength: 3 }), fc.subarray(NEUTRAL_POOL as Array<(typeof NEUTRAL_POOL)[number]>))
    .chain(([c, offKeys, neutral]) =>
      fc
        .tuple(
          fc.tuple(...offKeys.map((k) => offendingEntry(type, k))),
          offKeys.length < 3 ? opt(offendingEnabled) : fc.constant(undefined),
          fc.tuple(...neutral.map(([k, v]) => v.map((x) => keep(k, x)))),
          opt(trueLike),
        )
        .chain(([off, en, neu, tl]) => {
          const offending = en ? [...off, en] : off;
          // A true-like `enabled` is neutral; it is drawn only when `enabled` is not offending.
          const neutralEntries: Entry[] = [...neu];
          if (!en && tl !== undefined) neutralEntries.push({ key: "enabled", value: tl, erase: true });
          const base = c.map(([k, v]) => keep(k, v as string));
          return fc
            .tuple(
              fc.array(fc.nat({ max: base.length + neutralEntries.length }), { minLength: neutralEntries.length, maxLength: neutralEntries.length }),
              fc.array(fc.nat({ max: base.length + neutralEntries.length + offending.length }), { minLength: offending.length, maxLength: offending.length }),
            )
            .map(([atN, atO]) => insertAt(insertAt(base, neutralEntries, atN), offending, atO));
        }),
    );
}

const cleanTrigger: fc.Arbitrary<Pair[]> = fc.oneof(stateCore, numericCore);

const triggerCase: fc.Arbitrary<TriggerCase> = fc
  .tuple(
    fc.constantFrom<TriggerCase["type"]>("state", "numeric_state").chain((type) =>
      offendingTrigger(type).map((entries) => ({ type, entries })),
    ),
    fc.array(cleanTrigger, { maxLength: 2 }),
    fc.nat(),
  )
  .map(([t, others, i]) => ({ ...t, others, index: i % (others.length + 1) }));

function renderPairs(ps: ReadonlyArray<readonly [string, string]>, s: Syntax, style: Style, indent: string): string {
  if (style === "flow") return `{${ps.map(([k, v]) => `${renderKey(k, s)}: ${v}`).join(", ")}}`;
  return ps.map(([k, v], i) => `${i === 0 ? "" : indent}${renderKey(k, s)}: ${v}`).join("\n");
}

function renderTriggerCase(c: TriggerCase, s: Syntax, style: Style, withOffending: boolean): string {
  const under = c.entries.filter((e) => withOffending || !e.erase).map((e): [string, string] => [e.key, e.value]);
  const triggers = [...c.others.map((o) => o.map(([k, v]): [string, string] => [k, v as string]))];
  triggers.splice(c.index, 0, under);
  const m = s === "modern";
  const lines = [`- id: &${ANCHOR} p`];
  if (style === "flow") {
    lines.push(`  ${m ? "triggers" : "trigger"}: [${triggers.map((t) => renderPairs(t, s, style, "")).join(", ")}]`);
  } else {
    lines.push(`  ${m ? "triggers" : "trigger"}:`);
    for (const t of triggers) lines.push(`    - ${renderPairs(t, s, style, "      ")}`);
  }
  lines.push(`  ${m ? "actions" : "action"}: [{${m ? "action" : "service"}: light.turn_on, entity_id: light.hall}]`);
  return `${lines.join("\n")}\n`;
}

/** The trigger item's range, read independently with the yaml library (1-based, start to value end). */
function triggerRange(text: string, s: Syntax, index: number): unknown {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
  const node = doc.getIn([0, s === "modern" ? "triggers" : "trigger", index], true) as { range?: number[] };
  const [start, end] = node.range!;
  const a = lineCounter.linePos(start!);
  const b = lineCounter.linePos(end!);
  return { start: { line: a.line, col: a.col }, end: { line: b.line, col: b.col } };
}

const styleArb = fc.constantFrom<Style>("block", "flow");
const PROPERTY_1_SEED = 2026120501;

describe("Property 1: unmodelled trigger keys make the trigger Opaque", () => {
  it("the first offending key in document order names the Opaque trigger; coverage and diagnostics match the twin", () => {
    console.info(`Property 1 (trigger keys): fast-check seed ${PROPERTY_1_SEED}`);
    const counts: Record<ReasonKind, number> = { named: 0, unknown: 0, "enabled-off": 0, "enabled-other": 0 };
    fc.assert(
      fc.property(triggerCase, syntaxArb, styleArb, (c, syntax, style) => {
        const first = c.entries.find((e) => e.reason !== undefined)!;
        counts[first.reasonKind!] += 1;
        const text = renderTriggerCase(c, syntax, style, true);
        const result = parseAutomations(text);
        const twin = parseAutomations(renderTriggerCase(c, syntax, style, false));

        expect(twin.automations).toHaveLength(1);
        expect(result.automations).toHaveLength(1);
        // The twin's trigger is modelled, so the case is in the bug condition.
        expect(twin.automations[0]!.triggers[c.index]!.kind).toBe(c.type);

        const range = triggerRange(text, syntax, c.index);
        expect(result.automations[0]!.triggers[c.index]).toEqual({ kind: "opaque", reason: first.reason, range });

        const expected = stripRanges(twin.automations) as Array<{ triggers: unknown[] }>;
        expected[0]!.triggers[c.index] = { kind: "opaque", reason: first.reason };
        expect(stripRanges(result.automations)).toEqual(expected);

        expect(result.coverage.unsupported).toHaveLength(twin.coverage.unsupported.length + 1);
        expect(result.coverage.unsupported).toContainEqual({ automationId: "p", reason: first.reason, range });
        expect(result.coverage.total).toBe(twin.coverage.total);
        expect(result.coverage.supported).toBe(twin.coverage.supported - 1);

        expect(stripRanges(result.diagnostics)).toEqual(stripRanges(twin.diagnostics));
      }),
      { ...fcConfig, seed: PROPERTY_1_SEED },
    );
    console.info(`Property 1 (trigger keys): cases per first-offending-key kind ${JSON.stringify(counts)}`);
  });
});

// ---------------------------------------------------------------------------
// Property 3: fix checking, `enabled`.
// ---------------------------------------------------------------------------

// Feature: trigger-unmodelled-keys, Property 3: Bug Condition
// **Validates: Requirements 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 2.14**
//
// Random condition trees (depth up to 3; `state` and `numeric_state` leaves with one entity
// or an entity list; already-Opaque leaves: a `template` condition and a `state` condition
// without `entity_id`), service and `delay` actions, and modelled `state` triggers, with
// `enabled` drawn per node from absent / true-like / false-like / other / Stub and inserted
// at a drawn position. An independent reference computes the expected IR: the outermost
// modelled node whose `enabled` is not true-like becomes Opaque and its subtree disappears; a
// leaf is never expanded into `and`; already-Opaque leaves keep their reason. The expected
// `coverage.unsupported` items are the Opaque nodes of the IR in mapping order, each with its
// range. The expected diagnostics are one "value stubbed" warning per Stub in document order,
// then the twin's, then one no-op warning per newly Opaque action. The twin is the same
// automation without any `enabled`. Comparisons remove ranges.

type EnabledKind = "absent" | "on" | "off" | "other" | "stub";
interface EnabledDraw {
  kind: EnabledKind;
  /** YAML text of the value (absent for "absent"). */
  text?: string;
  /** Stub tag, for "stub". */
  tag?: string;
  /** Insertion position among the node's pairs (taken modulo the pair count + 1). */
  at: number;
}

const ENABLED_STUB = fc.constantFrom<[string, string]>(
  ["!secret flag", "!secret"],
  ["!input flag", "!input"],
  ["!env_var FLAG", "!env_var"],
);

const enabledDraw: fc.Arbitrary<EnabledDraw> = fc
  .tuple(
    fc.oneof(
      fc.constant<Omit<EnabledDraw, "at">>({ kind: "absent" }),
      trueLike.map((text): Omit<EnabledDraw, "at"> => ({ kind: "on", text })),
      ENABLED_OFF.map((text): Omit<EnabledDraw, "at"> => ({ kind: "off", text })),
      ENABLED_OTHER.map((text): Omit<EnabledDraw, "at"> => ({ kind: "other", text })),
      ENABLED_STUB.map(([text, tag]): Omit<EnabledDraw, "at"> => ({ kind: "stub", text, tag })),
    ),
    fc.nat({ max: 7 }),
  )
  .map(([e, at]) => ({ ...e, at }));

type CondTree =
  | { t: "state"; ids: string[]; idList: boolean; state: string[]; stateList: boolean; enabled: EnabledDraw }
  | { t: "numeric_state"; ids: string[]; idList: boolean; above?: number; below?: number; enabled: EnabledDraw }
  | { t: "template"; enabled: EnabledDraw }
  | { t: "no_entity"; enabled: EnabledDraw }
  | { t: "and" | "or" | "not"; children: CondTree[]; enabled: EnabledDraw };
type ActNode =
  | { t: "service"; service: string; ids: string[]; nested: boolean; enabled: EnabledDraw }
  | { t: "delay"; text: string; ms: number; enabled: EnabledDraw };
interface TrigNode {
  id: string;
  to: string;
  enabled: EnabledDraw;
}
interface EnabledAuto {
  triggers: TrigNode[];
  conditions: CondTree[];
  actions: ActNode[];
}

/** Entity object ids that are always valid (no leading, trailing or double underscore). */
const objectId = fc.stringMatching(/^[a-z][a-z0-9]{0,6}$/);
const condEntity = fc
  .tuple(fc.constantFrom("binary_sensor", "sensor", "input_boolean", "light", "foo"), objectId)
  .map(([d, n]) => `${d}.${n}`);
const idsArb = fc.oneof(
  condEntity.map((id) => ({ ids: [id], idList: false })),
  fc.uniqueArray(condEntity, { minLength: 1, maxLength: 3 }).map((ids) => ({ ids, idList: true })),
);

const condTree: fc.Arbitrary<CondTree> = fc.letrec<{ cond: CondTree }>((tie) => ({
  cond: fc.oneof(
    { maxDepth: 3, depthSize: "small", withCrossShrink: true },
    fc
      .tuple(idsArb, fc.oneof(name.map((s) => ({ state: [s], stateList: false })), fc.uniqueArray(name, { minLength: 1, maxLength: 3 }).map((state) => ({ state, stateList: true }))), enabledDraw)
      .map(([ids, st, enabled]): CondTree => ({ t: "state", ...ids, ...st, enabled })),
    fc
      .tuple(idsArb, opt(num.map(Number)), opt(num.map(Number)), enabledDraw)
      .filter(([, a, b]) => a !== undefined || b !== undefined)
      .map(([ids, above, below, enabled]): CondTree => ({
        t: "numeric_state",
        ...ids,
        ...(above !== undefined ? { above } : {}),
        ...(below !== undefined ? { below } : {}),
        enabled,
      })),
    enabledDraw.map((enabled): CondTree => ({ t: "template", enabled })),
    enabledDraw.map((enabled): CondTree => ({ t: "no_entity", enabled })),
    fc
      .tuple(fc.constantFrom<"and" | "or" | "not">("and", "or", "not"), fc.array(tie("cond"), { minLength: 1, maxLength: 3 }), enabledDraw)
      .map(([t, children, enabled]): CondTree => ({ t, children, enabled })),
  ),
})).cond;

const DELAYS: Array<[string, number]> = [["5", 5000], ['"00:00:05"', 5000], ["{seconds: 30}", 30000], ['"00:02:00"', 120000]];
const actNode: fc.Arbitrary<ActNode> = fc.oneof(
  fc
    .tuple(
      fc.oneof(
        fc.tuple(fc.constantFrom("light", "switch", "input_boolean"), fc.constantFrom("turn_on", "turn_off", "toggle")),
        fc.tuple(fc.constant("lock"), fc.constantFrom("lock", "unlock")),
      ),
      fc.uniqueArray(objectId, { minLength: 1, maxLength: 3 }),
      fc.boolean(),
      enabledDraw,
    )
    .map(([[d, s], names, nested, enabled]): ActNode => ({
      t: "service",
      service: `${d}.${s}`,
      ids: names.map((n) => `${d}.${n}`),
      nested,
      enabled,
    })),
  fc.tuple(fc.constantFrom(...DELAYS), enabledDraw).map(([[text, ms], enabled]): ActNode => ({ t: "delay", text, ms, enabled })),
);
const trigNode: fc.Arbitrary<TrigNode> = fc
  .tuple(fc.constantFrom("binary_sensor", "sensor", "input_boolean").chain((d) => objectId.map((n) => `${d}.${n}`)), name, enabledDraw)
  .map(([id, to, enabled]) => ({ id, to, enabled }));

const enabledAuto: fc.Arbitrary<EnabledAuto> = fc.record({
  triggers: fc.array(trigNode, { minLength: 1, maxLength: 2 }),
  conditions: fc.array(condTree, { maxLength: 3 }),
  actions: fc.array(actNode, { minLength: 1, maxLength: 3 }),
});

function flowWithEnabled(core: Array<[string, string]>, e: EnabledDraw, s: Syntax, withEnabled: boolean): string {
  const ps = [...core];
  if (withEnabled && e.kind !== "absent") ps.splice(e.at % (ps.length + 1), 0, ["enabled", e.text!]);
  return `{${ps.map(([k, v]) => `${renderKey(k, s)}: ${v}`).join(", ")}}`;
}

function renderCond(c: CondTree, s: Syntax, w: boolean): string {
  const ids = (x: { ids: string[]; idList: boolean }) => (x.idList ? q(x.ids) : q(x.ids[0]));
  switch (c.t) {
    case "state":
      return flowWithEnabled([["condition", "state"], ["entity_id", ids(c)], ["state", c.stateList ? q(c.state) : q(c.state[0])]], c.enabled, s, w);
    case "numeric_state": {
      const core: Array<[string, string]> = [["condition", "numeric_state"], ["entity_id", ids(c)]];
      if (c.above !== undefined) core.push(["above", String(c.above)]);
      if (c.below !== undefined) core.push(["below", String(c.below)]);
      return flowWithEnabled(core, c.enabled, s, w);
    }
    case "template":
      return flowWithEnabled([["condition", "template"], ["value_template", '"{{ true }}"']], c.enabled, s, w);
    case "no_entity":
      return flowWithEnabled([["condition", "state"], ["state", '"on"']], c.enabled, s, w);
    default:
      return flowWithEnabled(
        [["condition", c.t], ["conditions", `[${c.children.map((x) => renderCond(x, s, w)).join(", ")}]`]],
        c.enabled,
        s,
        w,
      );
  }
}

function renderAct(a: ActNode, s: Syntax, w: boolean): string {
  if (a.t === "delay") return flowWithEnabled([["delay", a.text]], a.enabled, s, w);
  const target: [string, string] = a.nested ? ["target", `{entity_id: ${q(a.ids)}}`] : ["entity_id", q(a.ids)];
  return flowWithEnabled([[SERVICE_KEY, a.service], target], a.enabled, s, w);
}

function renderTrig(t: TrigNode, s: Syntax, w: boolean): string {
  return flowWithEnabled([[TYPE_KEY, "state"], ["entity_id", q(t.id)], ["to", q(t.to)]], t.enabled, s, w);
}

function renderEnabledAuto(a: EnabledAuto, s: Syntax, withEnabled: boolean): string {
  const m = s === "modern";
  const list = <T>(xs: T[], r: (x: T, s: Syntax, w: boolean) => string) => `[${xs.map((x) => r(x, s, withEnabled)).join(", ")}]`;
  const lines = ["- id: p", "  mode: single"];
  lines.push(`  ${m ? "triggers" : "trigger"}: ${list(a.triggers, renderTrig)}`);
  if (a.conditions.length > 0) lines.push(`  ${m ? "conditions" : "condition"}: ${list(a.conditions, renderCond)}`);
  lines.push(`  ${m ? "actions" : "action"}: ${list(a.actions, renderAct)}`);
  return `${lines.join("\n")}\n`;
}

const notTrueLike = (e: EnabledDraw): boolean => e.kind === "off" || e.kind === "other" || e.kind === "stub";

function disabledReason(construct: "trigger" | "action" | "condition", e: EnabledDraw): string {
  if (e.kind === "stub") return `value stubbed (${e.tag!})`;
  return e.kind === "off" ? `${construct} disabled (enabled: false)` : `${construct} with non-boolean enabled`;
}

/** Reference IR of one condition (ranges omitted). */
function expectedCondition(c: CondTree): unknown {
  if (c.t === "template") return { kind: "opaque", reason: "unsupported condition type: template" };
  if (c.t === "no_entity") return { kind: "opaque", reason: "invalid entity_id: missing" };
  if (notTrueLike(c.enabled)) return { kind: "opaque", reason: disabledReason("condition", c.enabled) };
  if (c.t === "state" || c.t === "numeric_state") {
    const leaf = (entityId: string): unknown =>
      c.t === "state"
        ? { kind: "state", entityId, state: [...c.state] }
        : {
            kind: "numeric_state",
            entityId,
            ...(c.above !== undefined ? { above: c.above } : {}),
            ...(c.below !== undefined ? { below: c.below } : {}),
          };
    return c.ids.length === 1 ? leaf(c.ids[0]!) : { kind: "and", conditions: c.ids.map(leaf) };
  }
  return { kind: c.t, conditions: c.children.map(expectedCondition) };
}

function expectedAction(a: ActNode): unknown {
  if (notTrueLike(a.enabled)) return { kind: "opaque", reason: disabledReason("action", a.enabled) };
  if (a.t === "delay") return { kind: "delay", duration: a.ms };
  return { kind: "service", service: a.service, entityIds: [...a.ids] };
}

function expectedTrigger(t: TrigNode): unknown {
  if (notTrueLike(t.enabled)) return { kind: "opaque", reason: disabledReason("trigger", t.enabled) };
  return { kind: "state", entityIds: [t.id], to: [t.to] };
}

/** Opaque nodes of an IR value in mapping order (depth first, children in order). */
function opaqueNodes(value: unknown, out: Array<{ reason: string; range?: unknown }> = []): Array<{ reason: string; range?: unknown }> {
  if (Array.isArray(value)) {
    for (const v of value) opaqueNodes(v, out);
    return out;
  }
  if (value !== null && typeof value === "object") {
    const node = value as { kind?: unknown; reason?: string; range?: unknown; conditions?: unknown };
    if (node.kind === "opaque") out.push({ reason: node.reason!, ...(node.range !== undefined ? { range: node.range } : {}) });
    else if (Array.isArray(node.conditions)) opaqueNodes(node.conditions, out);
  }
  return out;
}

const stubDiagnostic = (tag: string): Diagnostic => ({
  severity: "warning",
  message: `${tag} value stubbed: its contents cannot be read here, so treated as a placeholder`,
  suggestion: "Paste the referenced contents inline to analyse them.",
});

function countEnabled(a: EnabledAuto, counts: Record<string, number>): void {
  const bump = (construct: string, e: EnabledDraw) => {
    const k = `${construct}:${e.kind}`;
    counts[k] = (counts[k] ?? 0) + 1;
  };
  const walk = (c: CondTree): void => {
    bump(`condition-${c.t}`, c.enabled);
    if (c.t === "and" || c.t === "or" || c.t === "not") c.children.forEach(walk);
  };
  a.triggers.forEach((t) => bump("trigger", t.enabled));
  a.conditions.forEach(walk);
  a.actions.forEach((x) => bump(`action-${x.t}`, x.enabled));
}

const PROPERTY_3_SEED = 2026120503;

describe("Property 3: enabled that is not true-like makes the construct Opaque", () => {
  it("the outermost non-true-like enabled gives one Opaque node; coverage and diagnostics match the reference", () => {
    console.info(`Property 3 (enabled): fast-check seed ${PROPERTY_3_SEED}`);
    const counts: Record<string, number> = {};
    fc.assert(
      fc.property(enabledAuto, syntaxArb, (a, syntax) => {
        countEnabled(a, counts);
        const text = renderEnabledAuto(a, syntax, true);
        const result = parseAutomations(text);
        const twin = parseAutomations(renderEnabledAuto(a, syntax, false));
        expect(twin.automations).toHaveLength(1);
        expect(result.automations).toHaveLength(1);

        const expectedAutomation = {
          id: "p",
          mode: "single",
          triggers: a.triggers.map(expectedTrigger),
          conditions: a.conditions.map(expectedCondition),
          actions: a.actions.map(expectedAction),
        };
        expect(stripRanges(result.automations[0])).toEqual(expectedAutomation);

        // One CoverageItem per Opaque node, in mapping order, with the node's range.
        const auto = result.automations[0]!;
        const opaques = opaqueNodes([auto.triggers, auto.conditions, auto.actions]);
        expect(opaques.map((o) => o.reason)).toEqual(
          opaqueNodes([expectedAutomation.triggers, expectedAutomation.conditions, expectedAutomation.actions]).map((o) => o.reason),
        );
        expect(result.coverage.unsupported).toEqual(opaques.map((o) => ({ automationId: "p", ...o })));

        const stubTags = [...text.matchAll(/!(?:secret|input|env_var)\b/g)].map((m) => m[0]);
        const noOps = a.actions
          .filter((x) => notTrueLike(x.enabled))
          .map((x): Diagnostic => ({ severity: "warning", message: `action treated as a no-op: ${disabledReason("action", x.enabled)}` }));
        expect(stripRanges(result.diagnostics)).toEqual(
          stripRanges([...stubTags.map(stubDiagnostic), ...twin.diagnostics, ...noOps]),
        );
      }),
      { ...fcConfig, seed: PROPERTY_3_SEED },
    );
    console.info(`Property 3 (enabled): nodes per construct and enabled kind ${JSON.stringify(counts)}`);
  });
});

// ---------------------------------------------------------------------------
// Property 4: `enabled` classification.
// ---------------------------------------------------------------------------

// Feature: trigger-unmodelled-keys, Property 4: Bug Condition
// **Validates: Requirements 2.4, 2.5, 2.10, 2.11, 2.12, 2.13, 3.2**
//
// The reference transcribes Home Assistant's cv.boolean line by line
// (homeassistant/helpers/config_validation.py L213-L226 at core commit e8ded26):
//
//   if isinstance(value, bool): return value
//   if isinstance(value, str):
//       value = value.lower().strip()
//       if value in ("1", "true", "yes", "on", "enable"): return True
//       if value in ("0", "false", "no", "off", "disable"): return False
//   elif isinstance(value, Number): return value != 0
//   raise Invalid(...)
//
// The whitespace set below is written independently of `src/parse/enabled.ts`: it lists
// the code points for which Python's str.isspace() is true, which is what str.strip()
// removes. A Stub is never passed to cv.boolean (Hauntproof reports it separately, Req 4.7).

/** Code points for which Python's str.isspace() is true. */
const PY_ISSPACE: ReadonlySet<number> = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d,
  0x1c, 0x1d, 0x1e, 0x1f,
  0x20, 0x85, 0xa0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

/** Code points JavaScript's String.prototype.trim() removes (WhiteSpace and LineTerminator). */
const JS_TRIM_SPACE: readonly number[] = [
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff,
];

const WHITESPACE_UNION: readonly string[] = [...new Set([...PY_ISSPACE, ...JS_TRIM_SPACE])]
  .sort((x, y) => x - y)
  .map((cp) => String.fromCodePoint(cp));

/** Python str.strip() with no argument: remove leading and trailing isspace() characters. */
function pyStrip(s: string): string {
  const chars = [...s];
  let start = 0;
  let end = chars.length;
  while (start < end && PY_ISSPACE.has(chars[start]!.codePointAt(0)!)) start++;
  while (end > start && PY_ISSPACE.has(chars[end - 1]!.codePointAt(0)!)) end--;
  return chars.slice(start, end).join("");
}

type CvBoolean = true | false | "raise";

/** Line-by-line transcription of cv.boolean (CV L213-L226). */
function cvBoolean(value: unknown): CvBoolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const v = pyStrip(value.toLowerCase());
    if (["1", "true", "yes", "on", "enable"].includes(v)) return true;
    if (["0", "false", "no", "off", "disable"].includes(v)) return false;
  } else if (typeof value === "number") {
    return value !== 0;
  }
  return "raise";
}

function referenceClassify(value: unknown): EnabledValue {
  if (typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "stub") {
    return { kind: "stub", stub: value as Stub };
  }
  const b = cvBoolean(value);
  return b === "raise" ? { kind: "other" } : b ? { kind: "on" } : { kind: "off" };
}

const CV_WORDS = ["1", "true", "yes", "on", "enable", "0", "false", "no", "off", "disable"] as const;

const whitespaceRun = fc.array(fc.constantFrom(...WHITESPACE_UNION), { maxLength: 3 }).map((a) => a.join(""));

/** One of the ten cv.boolean words in random letter case, padded with whitespace from the union. */
const paddedWord: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...CV_WORDS), fc.array(fc.boolean(), { minLength: 7, maxLength: 7 }), whitespaceRun, whitespaceRun)
  .map(([word, upper, left, right]) => left + [...word].map((c, i) => (upper[i] ? c.toUpperCase() : c)).join("") + right);

const plainScalar = fc.oneof(fc.boolean(), fc.integer(), fc.double(), fc.string(), fc.constant(null));

const stubValue: fc.Arbitrary<Stub> = fc.record({
  kind: fc.constant("stub" as const),
  tag: fc.constantFrom("!secret", "!input", "!env_var", "!include", "!include_dir_named"),
});

const enabledValue: fc.Arbitrary<unknown> = fc.oneof(
  fc.boolean(),
  fc.double(),
  fc.integer(),
  paddedWord,
  fc.string(),
  fc.constant(null),
  fc.array(plainScalar, { maxLength: 3 }),
  fc.dictionary(fc.string({ maxLength: 4 }), plainScalar, { maxKeys: 3 }),
  stubValue,
);

const PROPERTY_4_SEED = 2026120504;

describe("Property 4: enabled classification matches cv.boolean", () => {
  it("classifyEnabled agrees with the cv.boolean transcription on generated values", () => {
    console.info(`Property 4 (enabled classification): fast-check seed ${PROPERTY_4_SEED}`);
    const counts: Record<string, number> = {};
    fc.assert(
      fc.property(enabledValue, (value) => {
        const expected = referenceClassify(value);
        counts[expected.kind] = (counts[expected.kind] ?? 0) + 1;
        expect(classifyEnabled(value)).toEqual(expected);
      }),
      { ...fcConfig, seed: PROPERTY_4_SEED },
    );
    console.info(`Property 4 (enabled classification): cases per reference outcome ${JSON.stringify(counts)}`);
  });

  // Fixed examples for every outcome, so no case depends on what the generator drew.
  const stub: Stub = { kind: "stub", tag: "!secret" };
  it.each<[string, unknown, EnabledValue]>([
    ["true", true, { kind: "on" }],
    ["false", false, { kind: "off" }],
    ["1", 1, { kind: "on" }],
    ["0", 0, { kind: "off" }],
    ["-0", -0, { kind: "off" }],
    ["NaN", Number.NaN, { kind: "on" }],
    ["Infinity", Number.POSITIVE_INFINITY, { kind: "on" }],
    ["-Infinity", Number.NEGATIVE_INFINITY, { kind: "on" }],
    ["0.5", 0.5, { kind: "on" }],
    ['" Yes"', " Yes", { kind: "on" }],
    ['"ENABLE"', "ENABLE", { kind: "on" }],
    ['"OFF" + U+0085', "OFF\u0085", { kind: "off" }],
    ["U+001C + disable + U+001F", "\u001cdisable\u001f", { kind: "off" }],
    ['"0" padded with U+3000', "\u30000\u3000", { kind: "off" }],
    ['"on" + U+FEFF (JS trim strips it, Python does not)', "on\ufeff", { kind: "other" }],
    ['"o n"', "o n", { kind: "other" }],
    ['""', "", { kind: "other" }],
    ['"maybe"', "maybe", { kind: "other" }],
    ["template string", "{{ is_state('input_boolean.away', 'on') }}", { kind: "other" }],
    ["null", null, { kind: "other" }],
    ["[]", [], { kind: "other" }],
    ["[true]", [true], { kind: "other" }],
    ["{}", {}, { kind: "other" }],
    ["Stub !secret", stub, { kind: "stub", stub }],
  ])("%s", (_label, value, expected) => {
    expect(referenceClassify(value)).toEqual(expected);
    expect(classifyEnabled(value)).toEqual(expected);
  });
});

// ---------------------------------------------------------------------------
// Property 7: fix checking, condition keys.
// ---------------------------------------------------------------------------

// Feature: trigger-unmodelled-keys, Property 7: Bug Condition
// **Validates: Requirements 1.14, 1.15, 2.15, 2.16, 2.17, 3.21**
//
// The Property 3 condition trees (depth up to 3; `state` and `numeric_state` leaves with one
// entity or an entity list; already-Opaque `template` and entity-less `state` leaves), with 0
// to 2 unknown keys per node (`id`, `options`, `foo`, `<<`, an integer key, and keys of the
// other condition types), `enabled` drawn as in Property 3, and a drawn `match` value on
// `state` leaves, all inserted at drawn positions. An independent reference computes the
// expected IR: the outermost modelled node with an offending key (an unknown key, or an
// `enabled` that is not true-like; never `match`) becomes Opaque with the reason of its first
// offending key in document order, and its subtree disappears; a leaf is not expanded into
// `and`; already-Opaque leaves keep their reason. The expected `coverage.unsupported` items
// are the Opaque nodes of the IR in mapping order. The expected diagnostics are one "value
// stubbed" warning per inserted Stub in document order, then the twin's. The twin is the same
// automation without the inserted keys. Comparisons remove ranges.

type Kind7 = "state" | "numeric_state" | "template" | "no_entity" | "and" | "or" | "not";
type Extra7 =
  | { role: "unknown"; key: string; value: string }
  | { role: "enabled"; key: "enabled"; value: string; e: EnabledDraw }
  | { role: "match"; key: "match"; value: string };
interface Extras7 {
  extras: Extra7[];
  /** Insertion index of each extra among the node's pairs, applied in order and clamped. */
  at: number[];
}
type Cond7 = Extras7 &
  (
    | { t: "state"; ids: string[]; idList: boolean; state: string[]; stateList: boolean }
    | { t: "numeric_state"; ids: string[]; idList: boolean; above?: number; below?: number }
    | { t: "template" }
    | { t: "no_entity" }
    | { t: "and" | "or" | "not"; children: Cond7[] }
  );

const ANCHOR_7 = "a7";
const GENERIC_UNKNOWN = ["id", "options", "foo", "<<", INT_KEY] as const;
/** Keys of other condition types, unknown on this type (never a key the type reads or names). */
const OTHER_TYPE_KEYS: Record<Kind7, readonly string[]> = {
  state: ["value_template", "above", "below", "conditions"],
  numeric_state: ["for", "state", "match", "conditions"],
  and: ["entity_id", "state", "match"],
  or: ["entity_id", "state", "match"],
  not: ["entity_id", "state", "match"],
  template: [],
  no_entity: [],
};
const UNKNOWN_VALUES_7: Record<string, fc.Arbitrary<string>> = {
  id: name.map(q),
  options: fc.constant("{x: 1}"),
  foo: fc.constantFrom("1", "bar", "{a: 1}", "[1]"),
  "<<": fc.constant(`*${ANCHOR_7}`),
  [INT_KEY]: name.map(q),
  value_template: fc.constant('"{{ 1 }}"'),
  above: num,
  below: num,
  conditions: fc.constant("[]"),
  for: duration,
  state: fc.constant('"on"'),
  match: fc.constantFrom("any", "all"),
  entity_id: fc.constant("binary_sensor.x"),
};

function unknownExtra(key: string): fc.Arbitrary<Extra7> {
  const keyArb = key === INT_KEY ? fc.nat({ max: 99 }).map(String) : fc.constant(key);
  return fc.tuple(keyArb, UNKNOWN_VALUES_7[key]!).map(([k, value]): Extra7 => ({ role: "unknown", key: k, value }));
}

function extras7(t: Kind7): fc.Arbitrary<Extras7> {
  const pool = [...GENERIC_UNKNOWN, ...OTHER_TYPE_KEYS[t]];
  return fc
    .tuple(
      fc.shuffledSubarray(pool, { minLength: 0, maxLength: 2 }).chain((keys) => fc.tuple(...keys.map(unknownExtra))),
      enabledDraw,
      t === "state" ? opt(matchValue) : fc.constant(undefined),
    )
    .chain(([unknown, e, m]) => {
      const extras: Extra7[] = [...unknown];
      if (e.kind !== "absent") extras.push({ role: "enabled", key: "enabled", value: e.text!, e });
      if (m !== undefined) extras.push({ role: "match", key: "match", value: m });
      return fc
        .array(fc.nat({ max: 8 }), { minLength: extras.length, maxLength: extras.length })
        .map((at): Extras7 => ({ extras, at }));
    });
}

const stateList7 = fc.oneof(
  name.map((s) => ({ state: [s], stateList: false })),
  fc.uniqueArray(name, { minLength: 1, maxLength: 3 }).map((state) => ({ state, stateList: true })),
);

const cond7: fc.Arbitrary<Cond7> = fc.letrec<{ cond: Cond7 }>((tie) => ({
  cond: fc.oneof(
    { maxDepth: 3, depthSize: "small", withCrossShrink: true },
    fc.tuple(idsArb, stateList7, extras7("state")).map(([ids, st, x]): Cond7 => ({ t: "state", ...ids, ...st, ...x })),
    fc
      .tuple(idsArb, opt(num.map(Number)), opt(num.map(Number)), extras7("numeric_state"))
      .filter(([, a, b]) => a !== undefined || b !== undefined)
      .map(([ids, above, below, x]): Cond7 => ({
        t: "numeric_state",
        ...ids,
        ...(above !== undefined ? { above } : {}),
        ...(below !== undefined ? { below } : {}),
        ...x,
      })),
    extras7("template").map((x): Cond7 => ({ t: "template", ...x })),
    extras7("no_entity").map((x): Cond7 => ({ t: "no_entity", ...x })),
    fc
      .constantFrom<"and" | "or" | "not">("and", "or", "not")
      .chain((t) =>
        fc
          .tuple(fc.array(tie("cond"), { minLength: 1, maxLength: 3 }), extras7(t))
          .map(([children, x]): Cond7 => ({ t, children, ...x })),
      ),
  ),
})).cond;

function corePairs7(c: Cond7, w: boolean): Array<[string, string]> {
  const ids = (x: { ids: string[]; idList: boolean }) => (x.idList ? q(x.ids) : q(x.ids[0]));
  switch (c.t) {
    case "state":
      return [["condition", "state"], ["entity_id", ids(c)], ["state", c.stateList ? q(c.state) : q(c.state[0])]];
    case "numeric_state": {
      const core: Array<[string, string]> = [["condition", "numeric_state"], ["entity_id", ids(c)]];
      if (c.above !== undefined) core.push(["above", String(c.above)]);
      if (c.below !== undefined) core.push(["below", String(c.below)]);
      return core;
    }
    case "template":
      return [["condition", "template"], ["value_template", '"{{ true }}"']];
    case "no_entity":
      return [["condition", "state"], ["state", '"on"']];
    default:
      return [["condition", c.t], ["conditions", `[${c.children.map((x) => render7(x, w)).join(", ")}]`]];
  }
}

/** The node's pairs in document order; extras are present only when `w` is set. */
function orderedPairs7(c: Cond7, w: boolean): Array<{ key: string; value: string; extra?: Extra7 }> {
  const core = corePairs7(c, w).map(([key, value]) => ({ key, value }));
  if (!w) return core;
  return insertAt(core, c.extras.map((extra) => ({ key: extra.key, value: extra.value, extra })), c.at);
}

function render7(c: Cond7, w: boolean): string {
  return `{${orderedPairs7(c, w).map(({ key, value }) => `${key}: ${value}`).join(", ")}}`;
}

function renderAuto7(conditions: Cond7[], s: Syntax, w: boolean): string {
  const m = s === "modern";
  return [
    `- id: &${ANCHOR_7} p`,
    "  mode: single",
    `  ${m ? "triggers" : "trigger"}: [{${m ? "trigger" : "platform"}: state, entity_id: binary_sensor.m, to: "on"}]`,
    `  ${m ? "conditions" : "condition"}: [${conditions.map((c) => render7(c, w)).join(", ")}]`,
    `  ${m ? "actions" : "action"}: [{${m ? "action" : "service"}: light.turn_on, entity_id: light.hall}]`,
    "",
  ].join("\n");
}

/** First offending extra in document order: an unknown key or a non-true-like `enabled`. `match` never offends. */
function firstOffending7(c: Cond7): Extra7 | undefined {
  return orderedPairs7(c, true)
    .map((p) => p.extra)
    .find((x): x is Extra7 => x !== undefined && (x.role === "unknown" || (x.role === "enabled" && notTrueLike(x.e))));
}

/** Reference IR of one condition (ranges omitted). */
function expected7(c: Cond7): unknown {
  if (c.t === "template") return { kind: "opaque", reason: "unsupported condition type: template" };
  if (c.t === "no_entity") return { kind: "opaque", reason: "invalid entity_id: missing" };
  const off = firstOffending7(c);
  if (off?.role === "unknown") return { kind: "opaque", reason: `${c.t} condition with unknown key: ${off.key}` };
  if (off?.role === "enabled") return { kind: "opaque", reason: disabledReason("condition", off.e) };
  if (c.t === "state" || c.t === "numeric_state") {
    const leaf = (entityId: string): unknown =>
      c.t === "state"
        ? { kind: "state", entityId, state: [...c.state] }
        : {
            kind: "numeric_state",
            entityId,
            ...(c.above !== undefined ? { above: c.above } : {}),
            ...(c.below !== undefined ? { below: c.below } : {}),
          };
    return c.ids.length === 1 ? leaf(c.ids[0]!) : { kind: "and", conditions: c.ids.map(leaf) };
  }
  return { kind: c.t, conditions: c.children.map(expected7) };
}

/** Information only: nodes per first-offending reason kind. */
function count7(c: Cond7, counts: Record<string, number>): void {
  const off = firstOffending7(c);
  const k =
    c.t === "template" || c.t === "no_entity"
      ? "already-opaque"
      : off === undefined
        ? "none"
        : off.role === "unknown"
          ? "unknown"
          : `enabled-${off.role === "enabled" ? off.e.kind : "?"}`;
  counts[k] = (counts[k] ?? 0) + 1;
  if (c.t === "and" || c.t === "or" || c.t === "not") c.children.forEach((x) => count7(x, counts));
}

const PROPERTY_7_SEED = 2026120507;

describe("Property 7: an unknown condition key makes the condition Opaque", () => {
  it("the outermost node with an offending key gives one Opaque node; coverage and diagnostics match the reference", () => {
    console.info(`Property 7 (condition keys): fast-check seed ${PROPERTY_7_SEED}`);
    const counts: Record<string, number> = {};
    fc.assert(
      fc.property(fc.array(cond7, { minLength: 1, maxLength: 3 }), syntaxArb, (conditions, syntax) => {
        conditions.forEach((c) => count7(c, counts));
        const text = renderAuto7(conditions, syntax, true);
        const result = parseAutomations(text);
        const twin = parseAutomations(renderAuto7(conditions, syntax, false));
        expect(twin.automations).toHaveLength(1);
        expect(result.automations).toHaveLength(1);

        const expectedConditions = conditions.map(expected7);
        const expectedAutomation = { ...(stripRanges(twin.automations[0]) as object), conditions: expectedConditions };
        expect(stripRanges(result.automations[0])).toEqual(expectedAutomation);

        // One CoverageItem per Opaque node, in mapping order, with the node's range.
        const auto = result.automations[0]!;
        const opaques = opaqueNodes([auto.triggers, auto.conditions, auto.actions]);
        expect(opaques.map((o) => o.reason)).toEqual(opaqueNodes(expectedConditions).map((o) => o.reason));
        expect(result.coverage.unsupported).toEqual(opaques.map((o) => ({ automationId: "p", ...o })));

        const stubTags = [...text.matchAll(/!(?:secret|input|env_var)\b/g)].map((m) => m[0]);
        expect(stripRanges(result.diagnostics)).toEqual(stripRanges([...stubTags.map(stubDiagnostic), ...twin.diagnostics]));
      }),
      { ...fcConfig, seed: PROPERTY_7_SEED },
    );
    console.info(`Property 7 (condition keys): nodes per first-offending-key kind ${JSON.stringify(counts)}`);
  });
});
