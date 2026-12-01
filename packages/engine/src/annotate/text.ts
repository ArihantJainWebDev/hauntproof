/**
 * Every text template of the annotation (design "Line templates", D-7 to D-9).
 *
 * Text is built only here. Every User_Text value (entity ids, state values, area ids
 * and names, automation ids and aliases, sentences, opaque reasons, timer ids) goes
 * through `u()`, which returns it unchanged; the wording tests mask those values and
 * scan what is left. No markup: the UI renders these strings as plain text.
 * Step references are 1-based (D-8). Pure.
 */

import { printDuration, printThreshold } from "../spec/print";
import type { AmbientLevel, EnvCommand, SpecCondition } from "../types";
import type { FlipAnnotation } from "./types";

/** Marks a User_Text value. Returns it unchanged (D-7). */
export function u(value: string): string {
  return value;
}

/** "step 7" for trace[6] (D-8). */
export function stepRef(index: number): string {
  return `step ${index + 1}`;
}

/** "t = 65 s", "t = 2.5 s" (D-9). */
export function fmtTime(ms: number): string {
  return `t = ${String(ms / 1000)} s`;
}

/** The house-spec printer's duration in lower case; zero is "0 seconds" (D-9). */
export function fmtDuration(ms: number): string {
  return ms === 0 ? "0 seconds" : printDuration(ms).toLowerCase();
}

/** A trigger or condition threshold, as the house-spec printer writes numbers. */
export function fmtThreshold(n: number): string {
  return printThreshold(n);
}

/** A modelled lux value; null is "not set". */
export function fmtLux(n: number | null): string {
  return n === null ? "not set" : String(n);
}

/** A state value, or "(no state)" when there is none. */
export function fmtState(s: string | null | undefined): string {
  return s === null || s === undefined ? "(no state)" : u(s);
}

/** An automation by its alias in double quotes, else by its id. */
export function nameOf(automation: { id: string; alias?: string | undefined } | undefined, fallbackId: string): string {
  if (automation === undefined) return u(fallbackId);
  return automation.alias !== undefined && automation.alias !== "" ? `"${u(automation.alias)}"` : u(automation.id);
}

function orList(values: readonly string[]): string {
  return values.map(u).join(" or ");
}

/** "above 300 and below 1000", "above 300", "below 50", or "a numeric value". */
export function rangeText(above: number | undefined, below: number | undefined): string {
  const parts: string[] = [];
  if (above !== undefined) parts.push(`above ${fmtThreshold(above)}`);
  if (below !== undefined) parts.push(`below ${fmtThreshold(below)}`);
  return parts.length === 0 ? "a numeric value" : parts.join(" and ");
}

// ---------------------------------------------------------------------------
// Triggers (Requirement 4.2 to 4.5)
// ---------------------------------------------------------------------------

export function stateTriggerText(
  entityId: string,
  old: string | null,
  next: string,
  from: readonly string[] | undefined,
  to: readonly string[] | undefined,
): string {
  const filter: string[] = [];
  if (from !== undefined && from.length > 0) filter.push(`from: ${orList(from)}`);
  if (to !== undefined && to.length > 0) filter.push(`to: ${orList(to)}`);
  const suffix = filter.length > 0 ? ` (${filter.join(", ")})` : "";
  return `state ${u(entityId)} changed ${fmtState(old)} → ${fmtState(next)}${suffix}`;
}

export function numericTriggerText(entityId: string, above: number | undefined, below: number | undefined, value: string): string {
  const now = `(now ${u(value)})`;
  if (above !== undefined && below !== undefined) {
    return `numeric_state ${u(entityId)} entered the range above ${fmtThreshold(above)} and below ${fmtThreshold(below)} ${now}`;
  }
  if (above !== undefined) return `numeric_state ${u(entityId)} crossed above ${fmtThreshold(above)} ${now}`;
  if (below !== undefined) return `numeric_state ${u(entityId)} crossed below ${fmtThreshold(below)} ${now}`;
  return `numeric_state ${u(entityId)} changed to ${u(value)}`;
}

/** A `state` trigger's `for:` wait that expired. With only `from` set, the entity stayed away from it. */
export function stateWaitText(
  entityId: string,
  current: string | undefined,
  from: readonly string[] | undefined,
  to: readonly string[] | undefined,
  forMs: number,
): string {
  const d = fmtDuration(forMs);
  if (from !== undefined && from.length > 0 && (to === undefined || to.length === 0)) {
    return `state ${u(entityId)} stayed away from ${orList(from)} for ${d} (for: ${d}; now ${fmtState(current)})`;
  }
  return `state ${u(entityId)} stayed ${fmtState(current)} for ${d} (for: ${d})`;
}

/** A `numeric_state` trigger's `for:` wait that expired. */
export function numericWaitText(entityId: string, above: number | undefined, below: number | undefined, current: string | undefined, forMs: number): string {
  const d = fmtDuration(forMs);
  return `numeric_state ${u(entityId)} stayed ${rangeText(above, below)} for ${d} (for: ${d}; now ${fmtState(current)})`;
}

export function opaqueTriggerText(reason: string): string {
  return `unmodelled trigger (${u(reason)}) fired by the explorer's FireOpaque command`;
}

/** The stored description, used when the IR does not explain the step. */
export function recordedTriggerText(description: string): string {
  return u(description);
}

// ---------------------------------------------------------------------------
// Conditions and outcomes (Requirement 4.6 to 4.9)
// ---------------------------------------------------------------------------

const verdict = (passed: boolean) => (passed ? "passed" : "failed");

export function stateLeafText(entityId: string, states: readonly string[], observed: string | null, passed: boolean): string {
  return `${u(entityId)} is ${fmtState(observed)}, needs ${orList(states)}: ${verdict(passed)}`;
}

export function numericLeafText(entityId: string, above: number | undefined, below: number | undefined, observed: string | null, passed: boolean): string {
  return `${u(entityId)} is ${fmtState(observed)}, needs ${rangeText(above, below)}: ${verdict(passed)}`;
}

export function opaqueLeafText(passed: boolean): string {
  return `opaque condition (seeded choice): ${verdict(passed)}`;
}

export function skippedLeafText(leaf: { kind: "state"; entityId: string; state: readonly string[] } | { kind: "numeric_state"; entityId: string; above?: number; below?: number } | { kind: "opaque" }): string {
  if (leaf.kind === "opaque") return "opaque condition: not evaluated";
  const needs = leaf.kind === "state" ? orList(leaf.state) : rangeText(leaf.above, leaf.below);
  return `${u(leaf.entityId)} needs ${needs}: not evaluated`;
}

export function recordedLeafText(description: string, passed: boolean): string {
  return `${u(description)}: ${verdict(passed)}`;
}

export function outcomeText(
  outcome: "started" | "ignored_already_running" | "restarted" | "skipped_conditions_failed",
  mode: string,
  modeApproximated: boolean,
  failingTop: number | null,
): string {
  switch (outcome) {
    case "started":
      return "run started";
    case "restarted":
      return "restarted: the previous run was stopped (mode: restart)";
    case "ignored_already_running":
      return modeApproximated
        ? `ignored: already running (mode: ${u(mode)}, simulated as single)`
        : "ignored: already running (mode: single)";
    case "skipped_conditions_failed":
      return failingTop === null ? "did not run: a condition failed" : `did not run: condition ${failingTop + 1} failed`;
  }
}

/** "no conditions", "1 condition passed", "2 conditions passed". */
export function conditionSummary(topLevelCount: number): string {
  if (topLevelCount === 0) return "no conditions";
  return topLevelCount === 1 ? "1 condition passed" : `${topLevelCount} conditions passed`;
}

// ---------------------------------------------------------------------------
// Lines (Requirement 11)
// ---------------------------------------------------------------------------

export function envLine(command: EnvCommand, areaName: (areaId: string) => string, automationName: (id: string) => string): string {
  switch (command.kind) {
    case "Motion":
      return `Motion ${command.on ? "detected" : "cleared"} in ${areaName(command.area)}.`;
    case "Presence":
      return `${u(command.person)} ${command.home ? "arrives home" : "leaves home"}.`;
    case "Door":
      return `${u(command.entityId)} ${command.open ? "opened" : "closed"}.`;
    case "SetAmbient":
      return `Ambient light in ${areaName(command.area)} set to ${command.level}.`;
    case "ManualToggle":
      return `${u(command.light)} toggled by hand.`;
    case "FireOpaque":
      return `The explorer fires unmodelled trigger ${command.triggerIndex + 1} of ${automationName(command.automationId)}.`;
    case "Advance":
      return command.deltaMs === "to_next_timer" ? "Time advances to the next timer." : `Time advances ${fmtDuration(command.deltaMs)}.`;
  }
}

/** " Living room modelled lux 5 → 355." for each entry with a number. */
export function luxSuffix(entries: ReadonlyArray<{ areaName: string; before: number | null; after: number | null }>): string {
  return entries
    .filter((e) => e.before !== null || e.after !== null)
    .map((e) => ` ${e.areaName} modelled lux ${fmtLux(e.before)} → ${fmtLux(e.after)}.`)
    .join("");
}

/** What a reflected step did, for a report line. */
export function reflectedLightText(entityId: string, next: string): string {
  return next === "on" || next === "off" ? `${u(entityId)} turned ${next}` : `${u(entityId)} changed to ${u(next)}`;
}

export function reflectedAmbientText(areaName: string, level: AmbientLevel): string {
  return `ambient light in ${areaName} was set to ${level}`;
}

export function reportLineMatched(sensorId: string, value: number, delayMs: number, reflected: string, reflectedStep: number): string {
  return `${u(sensorId)} reports ${String(value)}, ${fmtDuration(delayMs)} after ${reflected} (${stepRef(reflectedStep)}).`;
}

export function reportLineSameInstant(sensorId: string, value: number, reflected: string, reflectedStep: number): string {
  return `${u(sensorId)} reports ${String(value)} at the same instant as ${reflected} (${stepRef(reflectedStep)}); zero report interval, approximate.`;
}

export function reportLineUnmatched(sensorId: string, value: number, modelled: number | null): string {
  return `${u(sensorId)} reports ${String(value)}; this cannot be traced to a modelled change (modelled lux: ${fmtLux(modelled)}).`;
}

export function timerLineWait(name: string): string {
  return `The for: wait of ${name} ended.`;
}

export function timerLineDelay(name: string, runStartStep: number): string {
  return `A delay in ${name} ended (run started at ${stepRef(runStartStep)}).`;
}

export function timerLineUnclassified(timerId: string): string {
  return `Timer ${u(timerId)} fired; no state changed at this step.`;
}

export function automationLine(name: string, triggerText: string, summary: string, outcome: string): string {
  return `${name} fired: ${triggerText}; ${summary}; ${outcome}.`;
}

/** A leaf's text without its ": passed" / ": failed" verdict, for the check named in a line. */
export function checkText(leafText: string): string {
  return leafText.replace(/: (passed|failed)$/, "");
}

/** `"A" was triggered (<trigger>) but did not run: condition 2 failed (<check>).` */
export function automationLineSkipped(name: string, triggerText: string, outcome: string, checks: readonly string[]): string {
  const detail = checks.length > 0 ? ` (${checks.join("; ")})` : "";
  return `${name} was triggered (${triggerText}) but ${outcome}${detail}.`;
}

/** `"A" was triggered (<trigger>) but was ignored: already running (mode: single).` */
export function automationLineIgnored(name: string, triggerText: string, outcome: string): string {
  return `${name} was triggered (${triggerText}) but was ${outcome}.`;
}

/** "turned light.x on", "locked lock.x", "set x to y". */
function writeVerb(entityId: string, next: string): string {
  if (next === "on" || next === "off") return `turned ${u(entityId)} ${next}`;
  if (next === "locked") return `locked ${u(entityId)}`;
  if (next === "unlocked") return `unlocked ${u(entityId)}`;
  return `set ${u(entityId)} to ${u(next)}`;
}

export function stateLineAutomation(name: string, entityId: string, next: string): string {
  return `${name} ${writeVerb(entityId, next)}.`;
}

export function stateLineEnvironment(entityId: string, old: string | null, next: string, source: { command: string } | "report", sourceStep: number): string {
  const from = source === "report" ? "the sensor report" : `the ${source.command} command`;
  return `${u(entityId)}: ${fmtState(old)} → ${fmtState(next)}, from ${from} (${stepRef(sourceStep)}).`;
}

export function stateLinePlain(entityId: string, old: string | null, next: string): string {
  return `${u(entityId)}: ${fmtState(old)} → ${fmtState(next)}.`;
}

export function violationSuffix(why: string): string {
  return ` Violates the rule: ${why}.`;
}

// ---------------------------------------------------------------------------
// Violations (Requirement 9)
// ---------------------------------------------------------------------------

/** A house-spec condition: atoms joined by " and ". */
export function specConditionText(cond: SpecCondition): string {
  return cond
    .map((a) =>
      a.kind === "is"
        ? `${u(a.entityId)} is ${a.negated ? "not " : ""}${u(a.state)}`
        : `${u(a.entityId)} is ${a.op} ${fmtThreshold(a.value)}`,
    )
    .join(" and ");
}

export function stabilityWhy(f: Pick<FlipAnnotation, "count" | "limit" | "windowMs">): string {
  return `flip ${f.count} of ${f.limit} allowed in ${fmtDuration(f.windowMs ?? 0)}`;
}

export function invariantWhy(
  guard: string,
  entityId: string,
  state: string,
  anchor: { step: number; time: number } | null,
  toleranceMs: number,
  deadline: number,
): string {
  const since = anchor === null ? "" : ` since ${stepRef(anchor.step)} (${fmtTime(anchor.time)})`;
  return `${guard} and ${u(entityId)} has been ${u(state)}${since}; the rule allows ${fmtDuration(toleranceMs)}, and the deadline passed at ${fmtTime(deadline)}`;
}

function sinceStimulus(stimulus: number | undefined): string {
  return stimulus === undefined ? "since the start of the trace" : `since ${stepRef(stimulus)}`;
}

export function oscillationWhy(f: Pick<FlipAnnotation, "count" | "limit" | "windowMs">, stimulus: number | undefined): string {
  return `flip ${f.count} of ${f.limit} allowed in ${fmtDuration(f.windowMs ?? 0)} with no outside command ${sinceStimulus(stimulus)}`;
}

export function loopCheckWhy(f: Pick<FlipAnnotation, "count" | "runs">, stimulus: number | undefined): string {
  const runs = f.runs ?? 0;
  return `flip ${f.count} with no outside command ${sinceStimulus(stimulus)}, from ${runs} separate ${runs === 1 ? "run" : "runs"}; this check has no time window`;
}

export function runawayWhy(cascadeBound: number, time: number, automationIds: readonly string[]): string {
  const from = automationIds.length > 0 ? automationIds.map(u).join(", ") : "no automation";
  return `more than ${cascadeBound} events at ${fmtTime(time)}, from ${from}`;
}

function openedRef(opened: { step: number | null; time: number }, withTime: boolean): string {
  if (opened.step === null) return fmtTime(opened.time);
  return withTime ? `${stepRef(opened.step)} (${fmtTime(opened.time)})` : stepRef(opened.step);
}

export function responseWhy(
  entityId: string,
  state: string,
  withinMs: number,
  opened: { step: number | null; time: number },
  deadline: number,
  stateAtDeadline: string | null,
): string {
  return `${u(entityId)} was not ${u(state)} within ${fmtDuration(withinMs)} of ${openedRef(opened, true)}; at the deadline (${fmtTime(deadline)}) it was ${fmtState(stateAtDeadline)}`;
}

export function responderRan(name: string, step: number, outcome: string): string {
  return `${name} ran at ${stepRef(step)}: ${outcome}`;
}

export function responderCondition(name: string, step: number, outcome: string, failedLeaves: readonly string[]): string {
  const detail = failedLeaves.length > 0 ? ` (${failedLeaves.join("; ")})` : "";
  return `${name} fired at ${stepRef(step)} but ${outcome}${detail}`;
}

export function responderNever(name: string, openedAtStep: number | null): string {
  return openedAtStep === null ? `${name} never fired before the deadline` : `${name} never fired between ${stepRef(openedAtStep)} and the deadline`;
}

export function unmetText(
  entityId: string,
  state: string,
  withinMs: number,
  opened: { step: number | null; time: number },
  responderTexts: readonly string[],
): string {
  const head = `${u(entityId)} was not ${u(state)} within ${fmtDuration(withinMs)} of ${openedRef(opened, false)}.`;
  return responderTexts.length > 0
    ? `${head} Automations that can set it: ${responderTexts.join("; ")}.`
    : `${head} No automation in these automations sets ${u(entityId)} to ${u(state)}.`;
}

export function noteNoWindowStep(): string {
  return "No step opened the response window at the expected time, so the explanation names only the window's start time.";
}

/** Fallback when no source-specific explanation applies (for example a flip source with no flip at the violation step). */
export function genericWhy(time: number): string {
  return `the rule is broken at ${fmtTime(time)}`;
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

export const NOTE_ENV_DISABLED = "The environment model was off for this trace, so no room lux is modelled.";

export function noteConditionsFallback(step: number): string {
  return `${stepRef(step)}: the stored condition results could not be paired with the automation's conditions; the stored descriptions are shown instead.`;
}

export function noteTriggerFallback(step: number): string {
  return `${stepRef(step)}: the trigger could not be explained from the automations; the stored description is shown instead.`;
}

export function noteInvariantAnchor(): string {
  return "No step before the violation put the forbidden entity into the forbidden state, so the explanation names no starting step.";
}
