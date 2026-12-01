/**
 * Fix text helpers and the claims-policy guard (Requirements 8.4, 13.7).
 * Source: .kiro/specs/fix-and-reverify/design.md, module table ("text.ts") and Property 11.
 *
 * Every "Why this might work", "What it assumes" and verdict string is built from fixed
 * text in `src/fix/` filled with computed values. User-supplied values (entity ids,
 * automation ids, aliases, EARS sentences) go through `verbatim()`, which returns them
 * unchanged (Requirement 8.4), following the `u()` convention of `src/annotate/text.ts`.
 * HA keys go through `haKey()` / `haSetting()` so they appear exactly as HA writes them.
 * No markup: the UI renders these strings as plain text.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

/** Requirement 13.7: words no fix or verdict text may use. */
export const BANNED_WORDS = ["safe", "proves", "proven", "guaranteed"] as const;

export type BannedWord = (typeof BANNED_WORDS)[number];

/** Whole word, case-insensitive (same pattern as the explorer's claims test). Global, for `matchAll`. */
const BANNED_PATTERN = new RegExp(`\\b(${BANNED_WORDS.join("|")})\\b`, "gi");

/** The HA keys the fix templates edit, written verbatim (Requirement 8.4). */
export type HaKey = "mode" | "above" | "below" | "for" | "to" | "from" | "id" | "delay";

/**
 * Marks a user-supplied value (entity id, automation id, alias, sentence) and returns it
 * unchanged. The banned-word check masks these values (see `checkBannedWords`).
 */
export function verbatim(value: string): string {
  return value;
}

/** An HA key as it appears in prose: `for` is written `for:` so HA users recognise it. */
export function haKey(key: HaKey): string {
  return key === "for" ? "for:" : key;
}

/** An HA setting as written in YAML, e.g. `mode: restart`, `above: 1000`, `for: "00:01:00"`. */
export function haSetting(key: HaKey, value: string | number): string {
  const rendered = typeof value === "number" ? String(value) : value;
  return `${key}: ${rendered}`;
}

/**
 * An automation for rationale text (Requirement 8.1): its id, followed by its alias in
 * double quotes when it has a non-empty alias, e.g. `living-room-off ("Living room off")`.
 */
export function automationRef(automation: { id: string; alias?: string | undefined }): string {
  const id = verbatim(automation.id);
  const alias = automation.alias;
  return alias !== undefined && alias !== "" ? `${id} ("${verbatim(alias)}")` : id;
}

/**
 * Claims-policy guard (Requirement 13.7). Returns the first banned word found in `text`
 * (lower case), or `null` when the text is clean. Matching is whole-word and
 * case-insensitive, so "unsafe" or "safety" do not match but "Safe" does.
 *
 * `verbatimValues` are the user-supplied values rendered into the text (entity ids,
 * automation ids, aliases, sentences). They are exempt: Requirement 8.4 requires them
 * verbatim, and the engine cannot reword a user's `lock.safe` entity.
 *
 * Coverage rule (Property 11): every character inside any occurrence of any value is
 * marked as covered, on the original text, and a banned match is exempt only when every
 * one of its characters is covered. Values are not removed from the text, so overlapping
 * values cannot hide or expose each other, and word boundaries are those of the rendered
 * text. (Sequential masking did: masking `motion-clear-0-motion-clear-off` first broke
 * the occurrence of `safe-motion-clear-0` in `safe-motion-clear-0-motion-clear-off`.)
 * The rule can only exempt text inside those values, or fixed text that equals a value;
 * the fixed text itself is covered by the source-literal scan of `src/fix/` (task 7.14).
 *
 * The guard returns a value instead of throwing: a caller that finds a word reports it
 * as an engine defect through its own error value.
 */
export function checkBannedWords(text: string, verbatimValues: readonly string[] = []): BannedWord | null {
  const covered = new Uint8Array(text.length);
  for (const value of verbatimValues) {
    if (value.length === 0) continue;
    for (let i = text.indexOf(value); i >= 0; i = text.indexOf(value, i + 1)) covered.fill(1, i, i + value.length);
  }
  for (const match of text.matchAll(BANNED_PATTERN)) {
    const word = match[1];
    if (word === undefined) continue;
    const end = match.index + match[0].length;
    for (let k = match.index; k < end; k += 1) {
      if (covered[k] !== 1) return word.toLowerCase() as BannedWord;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// restart_mode (Requirements 3.3, 3.4, 8.1 to 8.3; F-08)
// ---------------------------------------------------------------------------

/** 03 §3.6 caveat of `restart_mode` (Requirement 8.3). Appears verbatim in "What it assumes". */
export const RESTART_MODE_CAVEAT = "may cut a sequence short that should finish";

/** The target's mode before the edit, as the restart_mode text needs it. */
export interface RestartOldMode {
  /** IR mode value, e.g. "single" or "queued". */
  mode: string;
  /** True when Original_YAML writes a `mode` key on the target. */
  keyPresent: boolean;
  /** True for `queued`/`parallel`, simulated as single. */
  approximated: boolean;
}

/** "runs in mode: single", "runs in mode: queued, simulated as single", or the default case. */
function restartModeState(old: RestartOldMode): string {
  if (!old.keyPresent) return `has no ${haKey("mode")} key, so it runs in the HA default ${haSetting("mode", "single")},`;
  const setting = haSetting("mode", verbatim(old.mode));
  return old.approximated ? `runs in ${setting}, simulated as single,` : `runs in ${setting}`;
}

/** "Changing mode from single to restart" or, when the key is absent, "Adding mode: restart". */
function restartModeChange(old: RestartOldMode): string {
  return old.keyPresent
    ? `Changing ${haKey("mode")} from ${verbatim(old.mode)} to restart`
    : `Adding ${haSetting("mode", "restart")}`;
}

/** 1-based step references, matching the causal list ("step 7" for trace[6]). */
function stepList(indexes: readonly number[]): string {
  const refs = indexes.map((i) => `step ${i + 1}`);
  if (refs.length <= 1) return refs.join("");
  return `${refs.slice(0, -1).join(", ")} and ${refs[refs.length - 1] ?? ""}`;
}

/** One patched automation, as the restart_mode text needs it. */
export interface RestartAutomationText {
  /** `automationRef` of the automation. */
  automation: string;
  old: RestartOldMode;
  /** The automation's `delay` durations, already formatted. */
  delays: string;
  /** Counterexample step indexes where a trigger of the automation was ignored. */
  ignoredSteps: readonly number[];
}

/** The rationale paragraph for one patched automation. */
function restartModeRationaleOne(args: RestartAutomationText): string {
  const head =
    `${args.automation} ${restartModeState(args.old)} and waits in a ${haKey("delay")} (${args.delays}). ` +
    `While it waits, a new trigger is ignored because the automation is already running, so the waiting run ` +
    `finishes on the schedule of the first trigger. ${restartModeChange(args.old)} ` +
    `stops the waiting run when a new trigger's conditions pass and starts a new run, so the ${haKey("delay")} ` +
    `counts from the latest trigger.`;
  if (args.ignoredSteps.length === 0) return head;
  const plural = args.ignoredSteps.length > 1;
  return (
    `${head} In the counterexample, ${stepList(args.ignoredSteps)} ${plural ? "show" : "shows"} a trigger of ` +
    `${args.automation} ignored: already running.`
  );
}

/**
 * "Why this might work" for `restart_mode` (Requirement 8.1): for every patched automation,
 * its id and alias, the edited key (`mode`), the old and new values, and (Requirement 3.3)
 * the counterexample steps where a trigger of it was ignored because it was already
 * running. With several patched automations, a first sentence names them all.
 */
export function restartModeRationale(args: { automations: readonly RestartAutomationText[] }): string {
  const paragraphs = args.automations.map(restartModeRationaleOne);
  if (args.automations.length <= 1) return paragraphs.join("");
  const refs = andList(args.automations.map((a) => a.automation));
  return (
    `restart_mode sets ${haSetting("mode", "restart")} on ${String(args.automations.length)} involved automations: ` +
    `${refs}. ${paragraphs.join(" ")}`
  );
}

/** "What it assumes" for `restart_mode` (Requirements 8.2, 8.3), for every patched automation in turn. */
export function restartModeAssumes(args: { automations: readonly RestartAutomationText[] }): string[] {
  return args.automations.flatMap(restartModeAssumesOne);
}

function restartModeAssumesOne(args: RestartAutomationText): string[] {
  const out = [
    `${haSetting("mode", "restart")} ${RESTART_MODE_CAVEAT}: each new trigger of ${args.automation} whose conditions ` +
      `pass stops the running sequence, including its ${haKey("delay")} (${args.delays}).`,
    `Conditions are checked before the mode applies: a trigger whose conditions fail leaves the running sequence ` +
      `of ${args.automation} as it is.`,
  ];
  if (args.old.approximated) {
    out.push(
      `The current ${haSetting("mode", verbatim(args.old.mode))} is approximated as single by the simulator, so the re-check compares ` +
        `${haSetting("mode", "restart")} against single behaviour, not against queued or parallel runs.`,
    );
  }
  return out;
}

/** Not_Applicable reason (Requirement 3.4): the involved automation already restarts. */
export function restartModeAlreadyRestartReason(automation: string): string {
  return `${automation} already uses ${haSetting("mode", "restart")}, so restart_mode has nothing to change.`;
}

/** Not_Applicable reason (Requirement 2.2): the applicability rule, by name, was not met. */
export function restartModeNoMatchReason(): string {
  return (
    `restart_mode needs an involved automation in ${haSetting("mode", "single")} (or ${haSetting("mode", "queued")} / ` +
    `${haSetting("mode", "parallel")}, simulated as single) with at least one ${haKey("delay")} action; ` +
    `no involved automation matches.`
  );
}

// ---------------------------------------------------------------------------
// hysteresis (Requirements 4.5 to 4.7, 8.1 to 8.3; F-04, F-05)
// ---------------------------------------------------------------------------

/** 03 §3.6 caveat of `hysteresis` (Requirement 8.3). Appears verbatim in "What it assumes". */
export const HYSTERESIS_CAVEAT = "depends on the modelled contribution; real sensors and other lights may differ";

/** One light's Effective_Contribution, and whether it came from the default. */
export interface HysteresisLightText {
  entityId: string;
  lux: number;
  /** True when the layout gives no `contributionLux` and the Assumptions default was used. */
  fromDefault: boolean;
}

/** The computed threshold and its parts (F-04), as the hysteresis text needs them. */
export interface HysteresisValueText {
  /** Highest_Ambient_Lux + Area_Light_Sum + margin. */
  value: number;
  highestAmbientLux: number;
  /** Every ambient level at the highest value, in dark, dusk, day order. */
  highestLevels: readonly string[];
  areaLightSum: number;
  margin: number;
  contributions: readonly HysteresisLightText[];
}

/** The trigger and area the hysteresis text describes. */
export interface HysteresisTargetText {
  /** `automationRef` of the target. */
  automation: string;
  /** The lux sensor of the trigger that is listed in the area. */
  sensor: string;
  areaName: string;
  /** Lights of the area the target turns off with `light.turn_off`. */
  offLights: readonly string[];
  oldAbove: number;
  below?: number;
}

function lux(n: number): string {
  return `${String(n)} lx`;
}

/** "a", "a and b", "a, b and c". */
function andList(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1] ?? ""}`;
}

/** "day" or, for a tie, "dusk and day". */
function levelNames(levels: readonly string[]): string {
  return andList(levels.map(verbatim));
}

/** "600 lx ambient at day + 350 lx from the lights of Living room + 50 lx margin". */
function hysteresisSum(v: HysteresisValueText, areaName: string): string {
  return (
    `${lux(v.highestAmbientLux)} ambient at ${levelNames(v.highestLevels)} + ${lux(v.areaLightSum)} from the lights of ` +
    `${verbatim(areaName)} + ${lux(v.margin)} margin`
  );
}

/** One raised trigger, as the hysteresis text needs it. */
export interface HysteresisRaisedText {
  target: HysteresisTargetText;
  value: HysteresisValueText;
  /** 0-based trigger index in the automation; rendered 1-based. */
  triggerIndex: number;
}

/** A matching trigger the proposal leaves unchanged, and why. */
export interface HysteresisUnchangedText extends HysteresisRaisedText {
  kind: "already_high" | "empty_range";
}

/** "trigger 1 of bright-light-off ("...")". */
function triggerOf(r: HysteresisRaisedText): string {
  return `trigger ${String(r.triggerIndex + 1)} of ${r.target.automation}`;
}

/**
 * "Why this might work" for `hysteresis` (Requirement 8.1): for every raised trigger, the
 * automation id and alias, the edited key (`above`), the old and new values, the sensor
 * and the computed parts. With several raised triggers, a first sentence lists each
 * change; explanation paragraphs that would repeat word for word are given once.
 */
export function hysteresisRationale(args: { raised: readonly HysteresisRaisedText[] }): string {
  const paragraphs = [...new Set(args.raised.map(hysteresisRationaleOne))];
  if (args.raised.length <= 1) return paragraphs.join("");
  const changes = args.raised.map(
    (r) =>
      `${triggerOf(r)} on ${verbatim(r.target.sensor)} from ${String(r.target.oldAbove)} to ${String(r.value.value)}`,
  );
  return (
    `hysteresis changes ${haKey("above")} on ${String(args.raised.length)} triggers: ${andList(changes)}. ` +
    paragraphs.join(" ")
  );
}

/** The rationale paragraph for one raised trigger. */
function hysteresisRationaleOne(args: { target: HysteresisTargetText; value: HysteresisValueText }): string {
  const t = args.target;
  const v = args.value;
  const reachable = v.highestAmbientLux + v.areaLightSum;
  const offLights = andList(t.offLights.map(verbatim));
  return (
    `${t.automation} turns ${offLights} off when ${verbatim(t.sensor)} goes ${haKey("above")} ${String(t.oldAbove)}. ` +
    `The lights of ${verbatim(t.areaName)} add to the lux that sensor reads, so a light turning on can push the reading ` +
    `over the threshold and the automation switches the light off again. In the environment model the highest reading ` +
    `in ${verbatim(t.areaName)} is ${lux(reachable)} (${lux(v.highestAmbientLux)} ambient at ` +
    `${levelNames(v.highestLevels)} + ${lux(v.areaLightSum)} with every light of the area on). Changing ` +
    `${haKey("above")} from ${String(t.oldAbove)} to ${String(v.value)} puts the threshold ${lux(v.margin)} higher than ` +
    `that, so in the model the area's own lights can no longer push ${verbatim(t.sensor)} over it.`
  );
}

/** "What it assumes" line for a matching trigger the proposal leaves unchanged. */
function hysteresisUnchangedLine(u: HysteresisUnchangedText): string {
  const head = `${triggerOf(u)} keeps ${haSetting("above", u.target.oldAbove)} on ${verbatim(u.target.sensor)}`;
  const why =
    u.kind === "already_high" || u.target.below === undefined
      ? `it is already at or above its computed threshold ${String(u.value.value)}`
      : `raising it to ${String(u.value.value)} would make the range empty with ${haSetting("below", u.target.below)}`;
  return `${head}: ${why}, so this trigger is left unchanged.`;
}

/**
 * "What it assumes" for `hysteresis` (Requirements 4.7, 8.2, 8.3): the new `above` of every
 * raised trigger with its parts and the caveat, the margin, the highest ambient level and
 * its name, each light's contribution in every Area used (each Area once), and any
 * matching trigger left unchanged.
 */
export function hysteresisAssumes(args: {
  raised: readonly HysteresisRaisedText[];
  unchanged?: readonly HysteresisUnchangedText[];
}): string[] {
  const first = args.raised[0];
  if (first === undefined) return [];
  const many = args.raised.length > 1;
  const out: string[] = [];
  for (const r of args.raised) {
    const where = many ? ` for ${triggerOf(r)}` : "";
    out.push(`The new ${haSetting("above", r.value.value)}${where} (${hysteresisSum(r.value, r.target.areaName)}) ${HYSTERESIS_CAVEAT}.`);
  }
  const v = first.value;
  const levelWord = v.highestLevels.length > 1 ? "levels are" : "level is";
  out.push(
    `The margin of ${lux(v.margin)} is a chosen number, not a measurement.`,
    `The highest ambient ${levelWord} ${levelNames(v.highestLevels)} at ${lux(v.highestAmbientLux)}, from the modelling ` +
      `assumptions; a brighter real day can still push the reading over the threshold.`,
  );
  const areasSeen = new Set<string>();
  for (const r of args.raised) {
    const key = JSON.stringify([r.target.areaName, r.value.contributions]);
    if (areasSeen.has(key)) continue;
    areasSeen.add(key);
    for (const c of r.value.contributions) {
      const source = c.fromDefault ? "the default contribution, because layout.json gives none" : "from layout.json";
      out.push(`${verbatim(c.entityId)} in ${verbatim(r.target.areaName)} adds ${lux(c.lux)} (${source}).`);
    }
    if (r.value.contributions.length === 0) {
      out.push(`${verbatim(r.target.areaName)} lists no lights in layout.json, so no light contribution is added.`);
    }
  }
  for (const u of args.unchanged ?? []) out.push(hysteresisUnchangedLine(u));
  out.push(`Every light counts at full brightness while it is on; dimmed lights add less in a real room.`);
  return out;
}

/** Not_Applicable reason (Requirement 4.5): `above` is already at or over the computed value. */
export function hysteresisAlreadyHighReason(args: { target: HysteresisTargetText; value: HysteresisValueText }): string {
  const t = args.target;
  const v = args.value;
  return (
    `${t.automation} already has ${haSetting("above", t.oldAbove)} on ${verbatim(t.sensor)}, at or above the computed ` +
    `threshold ${String(v.value)} (${hysteresisSum(v, t.areaName)}), so hysteresis has nothing to raise.`
  );
}

/** Not_Applicable reason (Requirement 4.6): the new range above..below would be empty. */
export function hysteresisEmptyRangeReason(args: {
  target: HysteresisTargetText & { below: number };
  value: HysteresisValueText;
}): string {
  const t = args.target;
  const v = args.value;
  return (
    `${t.automation} also has ${haSetting("below", t.below)} on ${verbatim(t.sensor)}. Raising ${haKey("above")} to ` +
    `${String(v.value)} would make the range empty (a value would need to be ${haKey("above")} ${String(v.value)} and ` +
    `${haKey("below")} ${String(t.below)}), so the trigger could never fire.`
  );
}

/** Not_Applicable reason (Requirement 2.2): the applicability rule, by name, was not met. */
export function hysteresisNoMatchReason(): string {
  return (
    `hysteresis needs an involved automation with a numeric_state trigger that has an ${haKey("above")} value on a lux ` +
    `sensor listed in a layout.json area, and a light.turn_off action on a light in the same area; no involved ` +
    `automation matches.`
  );
}

// ---------------------------------------------------------------------------
// for_stabilisation (Requirements 5.3 to 5.5, 8.1 to 8.3; F-06, F-07)
// ---------------------------------------------------------------------------

/** 03 §3.6 caveat of `for_stabilisation` (Requirement 8.3). Appears verbatim in "What it assumes". */
export const FOR_STABILISATION_CAVEAT = "often only slows a loop";

/** One oscillating trigger, as the for_stabilisation text needs it. */
export interface ForStabilisationTriggerText {
  /** `automationRef` of the trigger's automation. */
  automation: string;
  /** `forStabilisationTriggerText` of the trigger. */
  trigger: string;
  /** Automation_Flips of the Oscillating_Entity this trigger caused in the counterexample. */
  flips: number;
  /** Existing `for:` duration (already formatted), for a trigger that is left unchanged. */
  existingFor?: string;
}

/** The parts of a trigger the text names. Lists render comma-joined, verbatim. */
export interface TriggerShapeText {
  kind: "state" | "numeric_state";
  entityIds: readonly string[];
  from?: readonly string[];
  to?: readonly string[];
  above?: number;
  below?: number;
}

/** "numeric_state trigger on sensor.living_room_lux with below: 50". */
export function forStabilisationTriggerText(t: TriggerShapeText): string {
  const settings: string[] = [];
  if (t.kind === "state") {
    if (t.from !== undefined) settings.push(haSetting("from", t.from.map(verbatim).join(", ")));
    if (t.to !== undefined) settings.push(haSetting("to", t.to.map(verbatim).join(", ")));
  } else {
    if (t.above !== undefined) settings.push(haSetting("above", t.above));
    if (t.below !== undefined) settings.push(haSetting("below", t.below));
  }
  const head = `${t.kind} trigger on ${andList(t.entityIds.map(verbatim))}`;
  return settings.length > 0 ? `${head} with ${andList(settings)}` : head;
}

function flipsText(n: number): string {
  return n === 1 ? "1 flip" : `${String(n)} flips`;
}

/** "the numeric_state trigger on sensor.x with above: 300 in bright-light-off ("...") (6 flips)". */
function oscillatingTriggerRef(t: ForStabilisationTriggerText): string {
  return `the ${t.trigger} in ${t.automation} (${flipsText(t.flips)})`;
}

/**
 * "Why this might work" for `for_stabilisation` (Requirements 5.5, 8.1): every patched
 * automation id and alias, the edited key (`for:`), the old value (no `for:`) and the new
 * value, the Oscillating_Entity, and the statement that adding `for:` often only slows a
 * loop and that re-verification checks it with the window-independent loop check.
 */
export function forStabilisationRationale(args: {
  entity: string;
  patched: readonly ForStabilisationTriggerText[];
  /** The written setting, e.g. `for: "00:01:00"`. */
  forSetting: string;
  /** The hold duration in words, e.g. "1 minute". */
  forDuration: string;
}): string {
  const entity = verbatim(args.entity);
  const plural = args.patched.length > 1;
  return (
    `In the counterexample, ${entity} keeps flipping, and ${andList(args.patched.map(oscillatingTriggerRef))} ` +
    `${plural ? "each cause" : "causes"} two or more of those flips. ${plural ? "These triggers have" : "This trigger has"} ` +
    `no ${haKey("for")} key today, so ${plural ? "each fires" : "it fires"} on the first matching change. Adding ` +
    `${args.forSetting} makes ${plural ? "each one" : "it"} fire only after the matching state has held for ` +
    `${args.forDuration}, so a short swing no longer starts a run. Adding ${haKey("for")} ${FOR_STABILISATION_CAVEAT}: ` +
    `if ${entity} itself keeps the reading on the triggering side, the automations still fight, once per hold period. ` +
    `Re-verification checks the patch with the window-independent loop check, which reports a loop however slowly it runs.`
  );
}

/** "What it assumes" for `for_stabilisation` (Requirements 8.2, 8.3). */
export function forStabilisationAssumes(args: {
  entity: string;
  patched: readonly ForStabilisationTriggerText[];
  unchanged: readonly ForStabilisationTriggerText[];
  forSetting: string;
  forDuration: string;
}): string[] {
  const out = [
    `Adding ${haKey("for")} ${FOR_STABILISATION_CAVEAT}; a loop that lasts longer than the hold period keeps running, ` +
      `just more slowly.`,
    `The hold period ${args.forSetting} (${args.forDuration}) is a chosen number, not a measurement.`,
    `A trigger counts as oscillating when it caused two or more automation flips of ${verbatim(args.entity)} in the ` +
      `counterexample: ${andList(args.patched.map(oscillatingTriggerRef))}.`,
  ];
  for (const t of args.unchanged) {
    out.push(
      `The ${t.trigger} in ${t.automation} (${flipsText(t.flips)}) already has ${haKey("for")} ` +
        `${t.existingFor ?? ""} and is left unchanged.`,
    );
  }
  out.push(
    `Triggers that caused fewer than two flips of ${verbatim(args.entity)} in the counterexample, such as the one that ` +
      `started it, are left unchanged.`,
  );
  return out;
}

/** Not_Applicable reason (Requirement 5.3): the finding is not a poltergeist. */
export function forStabilisationNotPoltergeistReason(ghostClass: string): string {
  return (
    `for_stabilisation targets flapping devices (poltergeist findings); this finding is a ${verbatim(ghostClass)}, ` +
    `so there is no oscillating trigger to hold with ${haKey("for")}.`
  );
}

/** Not_Applicable reason (Requirement 5.4, 2.2): no involved trigger caused two or more flips. */
export function forStabilisationNoOscillatingReason(entity: string | null): string {
  const subject = entity === null ? "the flapping entity" : verbatim(entity);
  return (
    `for_stabilisation needs an oscillating trigger: a state or numeric_state trigger of an involved automation that ` +
    `caused two or more automation flips of ${subject} in the counterexample; no involved trigger did.`
  );
}

/** Not_Applicable reason (Requirement 5.4): every oscillating trigger already has a `for:`. */
export function forStabilisationAllHaveForReason(args: {
  entity: string;
  triggers: readonly ForStabilisationTriggerText[];
}): string {
  const refs = args.triggers.map(
    (t) => `the ${t.trigger} in ${t.automation} (${haKey("for")} ${t.existingFor ?? ""})`,
  );
  return (
    `Every oscillating trigger of ${verbatim(args.entity)} already has a ${haKey("for")} key: ${andList(refs)}. ` +
    `for_stabilisation has nothing to add.`
  );
}

// ---------------------------------------------------------------------------
// Verdict text (Requirement 13)
// ---------------------------------------------------------------------------

/** The Explored_Bound values the verdict text names: N, K and S of Requirement 13.1. */
export interface VerdictBoundText {
  /** N: `ExploredBound.sequences`. */
  sequences: number;
  /** K: `ExploredBound.maxCommands` (equal to `Budget.maxCommands`). */
  maxCommands: number;
  /** S: `Budget.seed`, the first Reverify_Seed. */
  seed: number;
}

/** Ends `text` with a full stop unless it already ends with `.`, `!` or `?`. */
export function endSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** "<N> sequences of ≤<K> events (seed <S> + 3 fresh seeds)". */
export function verdictBoundPhrase(b: VerdictBoundText): string {
  return `${String(b.sequences)} sequences of ≤${String(b.maxCommands)} events (seed ${String(b.seed)} + 3 fresh seeds)`;
}

/** Requirement 13.1, word for word: "No violation of <sentence> in <bound>, under these assumptions." */
export function noViolationVerdictText(sentence: string, b: VerdictBoundText): string {
  return `No violation of ${verbatim(sentence)} in ${verdictBoundPhrase(b)}, under these assumptions.`;
}

/** Requirement 13.2: "Ghost persists." then the violated sentence and the Explored_Bound. */
export function ghostPersistsVerdictText(sentence: string, b: VerdictBoundText): string {
  return `Ghost persists. ${endSentence(`Violated: ${verbatim(sentence)}`)} Explored bound: ${verdictBoundPhrase(b)}.`;
}

/** Requirement 13.4: "New ghost introduced." then the title, the violated sentence and the Explored_Bound. */
export function newGhostVerdictText(title: string, sentence: string, b: VerdictBoundText): string {
  return (
    `New ghost introduced. ${endSentence(verbatim(title))} ${endSentence(`Violated: ${verbatim(sentence)}`)} ` +
    `Explored bound: ${verdictBoundPhrase(b)}.`
  );
}

/**
 * A duration in minutes and seconds (Requirement 13.3), e.g. "2 min 4 s", "0 min 2 s",
 * "1 min 0.5 s". Always both parts, so the shape does not depend on the value. Seconds
 * keep their millisecond fraction; virtual time is in whole ms, so no rounding happens.
 */
export function minutesSeconds(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = (ms - minutes * 60_000) / 1000;
  return `${String(minutes)} min ${String(seconds)} s`;
}

/** Requirement 13.3: the time between the last two flips of `entity` into `state`. */
export function flipPeriodSentence(entity: string, state: string, ms: number): string {
  return (
    `In the carried counterexample, the last two flips of ${verbatim(entity)} to ${verbatim(state)} are ` +
    `${minutesSeconds(ms)} apart.`
  );
}

/** Requirement 13.3 when the carried counterexample has no two flips into the same state. */
export function noFlipPeriodSentence(entity: string): string {
  return (
    `The carried counterexample has fewer than two automation flips of ${verbatim(entity)} to the same state, ` +
    `so no flip period is given.`
  );
}

/** Requirement 13.5. */
export const TIME_LIMIT_SENTENCE =
  "The time limit was reached, so the bound is what was explored before the search stopped.";

/** Requirement 13.6: "Other ghosts already known remain: <title>; <title>." */
export function preExistingGhostsSentence(titles: readonly string[]): string {
  return `Other ghosts already known remain: ${titles.map(verbatim).join("; ")}.`;
}

// ---------------------------------------------------------------------------
// motion_clear_off (Requirements 17.1, 17.4, 17.6, 8.1, 8.2; F-09)
// ---------------------------------------------------------------------------

/** One patched automation, as the motion_clear_off text needs it. */
export interface MotionClearEditText {
  /** `automationRef` of the patched automation. */
  automation: string;
  /** Motion sensors of the new `state` trigger, in trigger order. */
  sensors: readonly string[];
  /** Names of the layout areas that list those sensors, in layout order. */
  areaNames: readonly string[];
  /** The service of the removed action, `light.turn_off` or `switch.turn_off`. */
  turnOffService: string;
  /** Entities of the removed `turn_off` action. */
  entities: readonly string[];
  /** The removed delay in words, e.g. "1 minute". */
  delayDuration: string;
  /** The written hold setting, e.g. `for: "00:01:00"`. */
  forSetting: string;
  /** Id of the appended automation. */
  newAutomationId: string;
}

/** `to: "off"` as written into the new trigger. */
const MOTION_CLEAR_TO_SETTING = haSetting("to", `"off"`);

function motionClearRationaleOne(e: MotionClearEditText): string {
  const sensors = andList(e.sensors.map(verbatim));
  const entities = andList(e.entities.map(verbatim));
  const newId = verbatim(e.newAutomationId);
  return (
    `${e.automation} turns ${entities} on when ${sensors} changes to "on", waits in a ${haKey("delay")} ` +
    `(${e.delayDuration}), then runs ${verbatim(e.turnOffService)}. The ${haKey("delay")} counts from the change to ` +
    `"on", not from the moment motion clears, so when ${sensors} keeps reporting "on" for longer than ` +
    `${e.delayDuration}, ${entities} goes off while someone is still there. The patch removes the final ` +
    `${haKey("delay")} (${e.delayDuration}) and the ${verbatim(e.turnOffService)} action from ${e.automation}, and ` +
    `appends a new automation with ${haSetting("id", newId)} and ${haSetting("mode", "single")}: a state trigger on ` +
    `${sensors} with ${MOTION_CLEAR_TO_SETTING} and ${e.forSetting} that runs the removed ` +
    `${verbatim(e.turnOffService)} on ${entities}. ${entities} then goes off only after motion has been clear for ` +
    `${e.delayDuration}.`
  );
}

/**
 * "Why this might work" for `motion_clear_off` (Requirement 8.1): for every patched
 * automation, its id and alias, the removed `delay` and `turn_off` (old values), and the
 * new automation's `id`, `mode`, `to` and `for:` (new values). With several patched
 * automations, a first sentence names them all.
 */
export function motionClearRationale(args: { edits: readonly MotionClearEditText[] }): string {
  const paragraphs = args.edits.map(motionClearRationaleOne);
  if (args.edits.length <= 1) return paragraphs.join("");
  const refs = andList(args.edits.map((e) => e.automation));
  return (
    `motion_clear_off moves the final ${haKey("delay")} and turn_off of ${String(args.edits.length)} involved ` +
    `automations into new automations: ${refs}. ${paragraphs.join(" ")}`
  );
}

function motionClearAssumesOne(e: MotionClearEditText): string[] {
  const sensors = andList(e.sensors.map(verbatim));
  const entities = andList(e.entities.map(verbatim));
  const newId = verbatim(e.newAutomationId);
  const areas = e.areaNames.length > 0 ? andList(e.areaNames.map(verbatim)) : "the area";
  return [
    `${sensors} reports "off" when ${areas} is empty and "on" while someone is there; ${newId} relies on that ` +
      `to turn ${entities} off.`,
    `The hold duration ${e.forSetting} equals the removed ${haKey("delay")} of ${e.automation} (${e.delayDuration}); ` +
      `it is copied, not tuned.`,
    `${newId} has ${haSetting("mode", "single")} and no conditions, so it turns ${entities} off whenever ${sensors} ` +
      `has been "off" for ${e.delayDuration}, also when something other than ${e.automation} turned ${entities} on.`,
  ];
}

/**
 * "What it assumes" for `motion_clear_off` (Requirements 8.2, 17.6): for every patched
 * automation, that the motion sensor reports `off` when the area is empty, that the hold
 * duration equals the removed delay, and how the new automation behaves; then where the new
 * automations are placed.
 */
export function motionClearAssumes(args: { edits: readonly MotionClearEditText[] }): string[] {
  const out = args.edits.flatMap(motionClearAssumesOne);
  const plural = args.edits.length > 1;
  out.push(
    `The new ${plural ? "automations are" : "automation is"} appended at the end of the automation list, so the ` +
      `position-derived ids of the other automations do not change.`,
  );
  return out;
}

/** Not_Applicable reason (Requirements 17.1, 2.2): the applicability rule, by name, was not met. */
export function motionClearNoMatchReason(): string {
  return (
    `motion_clear_off needs an involved automation with a state trigger ${haSetting("to", `"on"`)} on a motion sensor ` +
    `listed in a layout.json area, whose actions end with its only ${haKey("delay")} followed by a light.turn_off ` +
    `or switch.turn_off on entities an earlier turn_on in the same automation turned on; no involved automation ` +
    `matches.`
  );
}

/**
 * Not_Applicable reason: the automation matches the rule except that it has more than one
 * `delay`. Moving only the final pair would leave an automation that matches again, so the
 * template is not offered.
 */
export function motionClearMultipleDelaysReason(automation: string, delays: number): string {
  return (
    `${automation} ends with a ${haKey("delay")} and a turn_off, but has ${String(delays)} ${haKey("delay")} actions; ` +
    `motion_clear_off only rewrites an automation whose final ${haKey("delay")} is its only one.`
  );
}

/** Not_Applicable reason (Requirement 17.4): the document is a single automation mapping. */
export function motionClearSingleMappingReason(automation: string): string {
  return (
    `${automation} matches, but the YAML is a single automation mapping, not a list or an automation: key with a ` +
    `list, so a new automation cannot be appended to a single mapping.`
  );
}
