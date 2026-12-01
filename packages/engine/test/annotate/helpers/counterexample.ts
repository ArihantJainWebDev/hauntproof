/**
 * Property-test helpers (task 8.1): counterexamples from generated runs and the
 * User_Text of an input, for masking. Hauntproof output, not an HA result.
 */

import { createSimulator } from "../../../src/sim";
import { runMonitors } from "../../../src/spec";
import type { Condition, Monitor, Trigger } from "../../../src/types";
import type { AnnotateInput, TraceAnnotation } from "../../../src/annotate/types";
import type { EnvRun } from "../../env/helpers/envHouse";
import { inputFor } from "./build";

/**
 * A counterexample for a generated run: `simulate` with a fresh environment model; the
 * violation is the first one `runMonitors` reports when monitors are given, otherwise a
 * synthetic oscillation violation at the last step.
 */
export function counterexampleOf(run: EnvRun, monitors?: Monitor[]): AnnotateInput {
  const { house, assumptions, seed, commands } = run;
  const init = (() => {
    const sim = createSimulator(house.ir, { seed, layout: house.layout, initialStates: { ...house.initialStates } });
    return sim.ok ? sim.sim.snapshot().states : {};
  })();
  return inputFor({
    ir: house.ir,
    layout: house.layout,
    commands,
    seed,
    assumptions,
    initialStates: house.initialStates,
    ...(monitors !== undefined && monitors.length > 0
      ? {
          violation: (t) => {
            const v = runMonitors(monitors, t, init).first;
            return v ?? { sentence: "Built-in oscillation monitor: synthetic test violation", monitor: "oscillation", stepIndex: Math.max(0, t.length - 1), time: t[t.length - 1]?.time ?? 0 };
          },
        }
      : {}),
  });
}

function conditionEntities(c: Condition, out: string[]): void {
  if (c.kind === "state") out.push(c.entityId, ...c.state);
  else if (c.kind === "numeric_state") out.push(c.entityId);
  else if (c.kind === "opaque") out.push(c.reason);
  else for (const child of c.conditions) conditionEntities(child, out);
}

function triggerTexts(t: Trigger, out: string[]): void {
  if (t.kind === "opaque") out.push(t.reason);
  else {
    out.push(...t.entityIds);
    if (t.kind === "state") out.push(...(t.from ?? []), ...(t.to ?? []));
  }
}

/** Every User_Text value the annotation may contain verbatim (glossary, A-14). */
export function userTexts(input: AnnotateInput, annotation?: TraceAnnotation): string[] {
  const out: string[] = [];
  for (const a of input.ir.automations) {
    out.push(a.id);
    if (a.alias !== undefined) out.push(a.alias);
    a.triggers.forEach((t) => triggerTexts(t, out));
    a.conditions.forEach((c) => conditionEntities(c, out));
    for (const x of a.actions) {
      if (x.kind === "service") out.push(x.service, ...x.entityIds);
      else if (x.kind === "opaque") out.push(x.reason);
    }
  }
  for (const area of input.layout.areas) {
    out.push(area.id, area.name, ...area.lights.map((l) => l.entityId), ...area.luxSensors, ...area.motionSensors, ...area.doors);
  }
  const cx = input.counterexample;
  out.push(cx.violation.sentence);
  for (const s of cx.trace) {
    if (s.effect !== undefined) out.push(s.effect.entityId, s.effect.new, ...(s.effect.old !== null ? [s.effect.old] : []));
    if (s.event.kind === "StateChanged" || s.event.kind === "SensorReport") out.push(s.event.entityId);
    if (s.event.kind === "TimerFired") out.push(s.event.id);
    if (s.event.kind === "EnvCommand") {
      const c = s.event.command;
      if (c.kind === "Presence") out.push(c.person);
      if (c.kind === "Door") out.push(c.entityId);
      if (c.kind === "ManualToggle") out.push(c.light);
      if (c.kind === "FireOpaque") out.push(c.automationId);
      if (c.kind === "Motion" || c.kind === "SetAmbient") out.push(c.area);
    }
    if (s.cause !== undefined) out.push(s.cause.automationId);
  }
  if (annotation !== undefined) for (const [k, v] of Object.entries(annotation.initialStates)) out.push(k, v);
  return [...new Set(out.filter((x) => x.length > 0))].sort((a, b) => b.length - a.length);
}

/** Replaces every User_Text value with a mask, longest first. */
export function mask(text: string, user: readonly string[]): string {
  let out = text;
  for (const u of user) out = out.split(u).join("\u00a7");
  return out;
}

/** Every text field of an annotation. */
export function textFields(a: TraceAnnotation): string[] {
  const out: string[] = [...a.notes, a.violation.why, a.violation.sentence];
  for (const s of a.steps) {
    out.push(s.line);
    if (s.automation !== undefined) {
      out.push(s.automation.triggerText, s.automation.outcomeText, ...s.automation.conditions.map((c) => c.text));
    }
    if (s.violation !== undefined) out.push(s.violation.why);
  }
  if (a.unmetResponse !== undefined) out.push(a.unmetResponse.text, ...a.unmetResponse.responders.map((r) => r.text));
  return out;
}
