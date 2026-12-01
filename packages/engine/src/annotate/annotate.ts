/**
 * annotateCounterexample (M6; Requirements 1 to 12; design "Stages").
 *
 * 1. checkTrace; 2. setup (initial states, replay check); 3. indexes; 4. one forward
 * pass over the trace with a state fold; 5. the violation explanation; 6. the lines.
 * Pure and synchronous: no clock, no randomness, no exceptions. Optional fields are
 * omitted, never set to undefined, so the result survives JSON unchanged.
 */

import type { Automation, TraceStep } from "../types";
import { fallbackConditions, walkConditions } from "./conditions";
import { causeOf, classifyTimer } from "./causes";
import { createFlipCounter } from "./flips";
import { createStateFold } from "./fold";
import { buildIndexes } from "./indexes";
import { modelled, reportFor, roomLuxOf, type LuxChange, type LuxContext } from "./lux";
import { explainUnmet } from "./response";
import { setup } from "./setup";
import {
  automationLine,
  automationLineIgnored,
  automationLineSkipped,
  checkText,
  conditionSummary,
  envLine,
  luxSuffix,
  nameOf,
  NOTE_ENV_DISABLED,
  noteConditionsFallback,
  noteTriggerFallback,
  outcomeText,
  reflectedAmbientText,
  reflectedLightText,
  reportLineMatched,
  reportLineSameInstant,
  reportLineUnmatched,
  stateLineAutomation,
  stateLineEnvironment,
  stateLinePlain,
  timerLineDelay,
  timerLineUnclassified,
  timerLineWait,
  u,
  violationSuffix,
} from "./text";
import { describeTrigger } from "./trigger";
import type {
  AnnotateInput,
  AnnotateResult,
  AutomationAnnotation,
  EdgeAnnotation,
  EffectAnnotation,
  FlipAnnotation,
  ReportAnnotation,
  StepAnnotation,
  StepWhat,
  TraceAnnotation,
  UnmetResponseExplanation,
} from "./types";
import { ANNOTATION_VERSION } from "./types";
import { checkTrace } from "./validate";
import { explainViolation } from "./violation";

export const NOTE_ZERO_INTERVAL =
  "The report interval is 0, so a report and later writes share one instant; report links are approximate.";

/** Per-step facts gathered by the forward pass, before the line is written. */
interface Part {
  what: StepWhat;
  automation?: AutomationAnnotation;
  /** Top-level condition where evaluation stopped on false (exact walks only). */
  failingTop: number | null;
  effect?: EffectAnnotation;
  lux: Array<{ areaIndex: number; before: number | null; after: number | null }>;
  roomLux: Record<string, number | null>;
  report?: ReportAnnotation;
  edge?: EdgeAnnotation;
  flips?: FlipAnnotation;
}

export function annotateCounterexample(input: AnnotateInput): AnnotateResult {
  const cx = input.counterexample;
  const problem = checkTrace(cx.trace, cx.violation);
  if (problem !== undefined) return { ok: false, error: { code: "invalid_trace", message: problem } };
  const prepared = setup(input);
  if (!prepared.ok) return { ok: false, error: prepared.error };

  const { ir, layout } = input;
  const trace = cx.trace;
  const assumptions = cx.assumptions;
  const idx = buildIndexes(trace, ir, layout);
  const ctx: LuxContext = { layout, assumptions, idx };
  const notes: string[] = [];
  const note = (text: string): void => {
    if (!notes.includes(text)) notes.push(text);
  };
  if (!assumptions.environmentEnabled) note(NOTE_ENV_DISABLED);

  const automationOf = (id: string): Automation | undefined => {
    const k = idx.automationById.get(id);
    return k === undefined ? undefined : ir.automations[k];
  };
  const nameById = (id: string): string => nameOf(automationOf(id), id);
  const areaNameAt = (ai: number): string => {
    const a = layout.areas[ai]!;
    return a.name !== "" ? u(a.name) : u(a.id);
  };
  const areaName = (areaId: string): string => {
    const ai = idx.areaIndexById.get(areaId);
    return ai === undefined ? u(areaId) : areaNameAt(ai);
  };

  // ---- forward pass ---------------------------------------------------------
  const fold = createStateFold(prepared.initialStates, layout.areas.length);
  let beforeInstant = fold.copy();
  let prevTime = trace[0]!.time;
  const luxChangesAt = new Map<number, LuxChange[]>();
  const counter = createFlipCounter(cx.violation, trace);
  const parts: Part[] = [];

  for (const step of trace) {
    const i = step.index;
    if (step.time > prevTime) {
      beforeInstant = fold.copy();
      prevTime = step.time;
    }
    const part: Part = { what: { kind: "state_change" }, failingTop: null, lux: [], roomLux: {} };
    const ev = step.event;
    if (step.channel === "env" && ev.kind === "EnvCommand") {
      part.what = { kind: "env_command", command: ev.command };
      if (ev.command.kind === "SetAmbient") {
        const ai = idx.areaIndexById.get(ev.command.area);
        if (ai !== undefined) {
          const before = modelled(ctx, ai, fold);
          fold.setLevel(ai, ev.command.level);
          part.lux.push({ areaIndex: ai, before, after: modelled(ctx, ai, fold) });
        }
      }
    } else if (step.channel === "sensor" && ev.kind === "SensorReport") {
      part.what = { kind: "sensor_report", entityId: ev.entityId, value: ev.value };
      const r = reportFor(ctx, { ...step, event: ev }, beforeInstant, fold, luxChangesAt);
      part.report = r.report;
      if (r.approximate) note(NOTE_ZERO_INTERVAL);
    } else if (step.channel === "timer" && ev.kind === "TimerFired") {
      part.what = { kind: "timer", timerId: ev.id, timer: classifyTimer(trace, i, idx) };
    } else if (step.channel === "automation" && step.cause !== undefined) {
      part.what = { kind: "automation" };
      const cause = step.cause;
      const automation = automationOf(cause.automationId);
      const trig = describeTrigger(automation, cause, step, trace, (id) => fold.get(id));
      if (trig.fallback) note(noteTriggerFallback(i));
      const walk =
        automation !== undefined
          ? walkConditions(automation.conditions, cause.conditions, cause.runOutcome, (id) => fold.get(id))
          : fallbackConditions(cause.conditions);
      if (!walk.exact) note(noteConditionsFallback(i));
      const mode = automation?.mode ?? "single";
      const modeApproximated = automation?.modeApproximated === true;
      part.failingTop = walk.failingTop;
      part.automation = {
        automationId: cause.automationId,
        alias: automation?.alias ?? null,
        mode,
        modeApproximated,
        triggerIndex: cause.triggerIndex,
        triggerKind: trig.kind,
        triggerEntityId: trig.entityId,
        triggerText: trig.text,
        recordedTriggerDescription: cause.triggerDescription,
        conditions: walk.conditions,
        conditionsExact: walk.exact,
        outcome: cause.runOutcome,
        outcomeText: outcomeText(cause.runOutcome, mode, modeApproximated, walk.exact ? walk.failingTop : null),
        causedByStep: cause.causedByStep ?? null,
        writes: (idx.writesOf.get(i) ?? []).slice(),
      };
    } else if (step.effect !== undefined) {
      const effect = step.effect;
      part.what = { kind: "state_change" };
      part.effect = { entityId: effect.entityId, old: effect.old, new: effect.new, cause: causeOf(trace, i) };
      const by = step.cause?.causedByStep;
      if (step.cause !== undefined && by !== undefined) {
        part.edge = {
          automationId: step.cause.automationId,
          fromEntityId: parts[by]?.automation?.triggerEntityId ?? null,
          toEntityId: effect.entityId,
        };
      }
      const areas = idx.areasOfLight.get(effect.entityId) ?? [];
      const befores = areas.map((ai) => modelled(ctx, ai, fold));
      fold.apply(effect);
      areas.forEach((ai, k) => part.lux.push({ areaIndex: ai, before: befores[k]!, after: modelled(ctx, ai, fold) }));
    }
    if (step.effect !== undefined && part.effect === undefined) fold.apply(step.effect);
    for (const l of part.lux) {
      if (l.before === l.after) continue;
      const list = luxChangesAt.get(step.time);
      if (list === undefined) luxChangesAt.set(step.time, [{ step: i, areaIndex: l.areaIndex }]);
      else list.push({ step: i, areaIndex: l.areaIndex });
    }
    part.roomLux = roomLuxOf(ctx, fold);
    if (counter !== undefined) part.flips = counter.onStep(step);
    parts.push(part);
  }

  // ---- violation --------------------------------------------------------------
  const v = cx.violation;
  const explained = explainViolation({
    trace,
    violation: v,
    flipsAtViolation: parts[v.stepIndex]!.flips,
    cascadeBound: assumptions.cascadeBound,
  });
  for (const n of explained.notes) note(n);
  let explanation = explained.explanation;
  let unmetResponse: UnmetResponseExplanation | undefined;
  const monitor = v.monitor;
  if (monitor !== "oscillation" && monitor !== "runaway_loop" && monitor.kind === "Response") {
    const unmet = explainUnmet({
      ir,
      trace,
      violation: v,
      monitor,
      initialStates: prepared.initialStates,
      nameById,
      runInfo: (j) => {
        const p = parts[j];
        return p?.automation === undefined ? undefined : { outcomeText: p.automation.outcomeText, failedLeaves: failedLeavesOf(p) };
      },
    });
    explanation = { ...explanation, entityId: monitor.required.entityId, anchorStep: unmet.explanation.openedAtStep, why: unmet.why };
    unmetResponse = unmet.explanation;
    for (const n of unmet.notes) note(n);
  }

  // ---- lines --------------------------------------------------------------------
  const reflectedText = (k: number): string => {
    const s = trace[k]!;
    if (s.event.kind === "EnvCommand" && s.event.command.kind === "SetAmbient") {
      return reflectedAmbientText(areaName(s.event.command.area), s.event.command.level);
    }
    return s.effect !== undefined ? reflectedLightText(s.effect.entityId, s.effect.new) : stateLinePlainRef(s);
  };
  const luxText = (part: Part): string =>
    luxSuffix(part.lux.map((l) => ({ areaName: areaNameAt(l.areaIndex), before: l.before, after: l.after })));

  const steps: StepAnnotation[] = trace.map((step, i) => {
    const part = parts[i]!;
    let line = lineFor(step, part);
    if (i === v.stepIndex) line += violationSuffix(explanation.why);
    // Field order is fixed so the golden file is stable.
    return {
      index: step.index,
      time: step.time,
      channel: step.channel,
      line,
      what: part.what,
      ...(part.automation !== undefined ? { automation: part.automation } : {}),
      ...(part.effect !== undefined ? { effect: part.effect } : {}),
      lux: part.lux.map((l) => ({ areaId: layout.areas[l.areaIndex]!.id, before: l.before, after: l.after })),
      roomLux: part.roomLux,
      ...(part.report !== undefined ? { report: part.report } : {}),
      ...(part.edge !== undefined ? { edge: part.edge } : {}),
      ...(part.flips !== undefined ? { flips: part.flips } : {}),
      ...(i === v.stepIndex ? { violation: { sentence: v.sentence, why: explanation.why } } : {}),
    };
  });

  function lineFor(step: TraceStep, part: Part): string {
    const what = part.what;
    switch (what.kind) {
      case "env_command":
        return envLine(what.command, areaName, nameById) + luxText(part);
      case "sensor_report": {
        const r = part.report!;
        const last = r.reflectsSteps[r.reflectsSteps.length - 1];
        if (!r.matches || last === undefined) return reportLineUnmatched(r.sensorId, r.value, r.modelledLux);
        return r.exact
          ? reportLineMatched(r.sensorId, r.value, r.delayMs ?? 0, reflectedText(last), last)
          : reportLineSameInstant(r.sensorId, r.value, reflectedText(last), last);
      }
      case "timer":
        switch (what.timer.kind) {
          case "wait_expiry":
            return timerLineWait(nameById(what.timer.automationId));
          case "delay_end":
            return timerLineDelay(nameById(what.timer.automationId), what.timer.runStartStep);
          case "unclassified":
            return timerLineUnclassified(what.timerId);
        }
      case "automation": {
        const a = part.automation!;
        const name = nameById(a.automationId);
        if (a.outcome === "skipped_conditions_failed") return automationLineSkipped(name, a.triggerText, a.outcomeText, failedLeavesOf(part));
        if (a.outcome === "ignored_already_running") return automationLineIgnored(name, a.triggerText, a.outcomeText);
        const top = automationOf(a.automationId)?.conditions.length ?? a.conditions.length;
        return automationLine(name, a.triggerText, conditionSummary(top), a.outcomeText);
      }
      case "state_change": {
        const e = part.effect;
        if (e === undefined) return stateLinePlainRef(step);
        let line: string;
        if (e.cause.kind === "automation") line = stateLineAutomation(nameById(e.cause.automationId), e.entityId, e.new);
        else if (e.cause.kind === "environment") {
          const src = trace[e.cause.step]!;
          const source = src.channel === "sensor" || src.event.kind !== "EnvCommand" ? ("report" as const) : { command: src.event.command.kind };
          line = stateLineEnvironment(e.entityId, e.old, e.new, source, e.cause.step);
        } else line = stateLinePlain(e.entityId, e.old, e.new);
        return line + luxText(part);
      }
    }
  }

  const annotation: TraceAnnotation = {
    version: ANNOTATION_VERSION,
    initialStates: prepared.initialStates,
    steps,
    violation: explanation,
    ...(unmetResponse !== undefined ? { unmetResponse } : {}),
    notes,
  };
  return { ok: true, annotation };
}

/** Checks (leaf texts without their verdict) under the failing top-level condition; all failed leaves when not exact. */
function failedLeavesOf(part: Part): string[] {
  const a = part.automation;
  if (a === undefined) return [];
  const ft = part.failingTop;
  const failed =
    a.conditionsExact && ft !== null
      ? a.conditions.filter((c) => c.evaluated && (c.path === String(ft) || c.path.startsWith(`${ft}.`)))
      : a.conditions.filter((c) => c.passed === false);
  return failed.map((c) => checkText(c.text));
}

/** A state line from the raw step, for steps the pass could not classify. */
function stateLinePlainRef(step: TraceStep): string {
  if (step.event.kind === "StateChanged") return stateLinePlain(step.event.entityId, step.event.old, step.event.new);
  if (step.event.kind === "SensorReport") return reportLineUnmatched(step.event.entityId, step.event.value, null);
  if (step.event.kind === "TimerFired") return timerLineUnclassified(step.event.id);
  return stateLinePlain("(unknown)", null, "(unknown)");
}
