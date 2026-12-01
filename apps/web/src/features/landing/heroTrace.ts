import type { Finding, Layout, TraceStep } from "@hauntproof/engine";
import { parseLayout } from "../../samples";
import { checkTrace } from "../replay/traceProjection";
import { isAutomationFlipOf } from "../replay/twinModel";

/**
 * The recorded lux-loop counterexample the landing hero plays back (Req 1.9).
 * It comes from a golden file written from real engine output; nothing here
 * simulates or invents a step.
 */
export interface HeroTrace {
  trace: TraceStep[];
  /** Index of the first violating step, from the recorded finding. Null when the file records none. */
  violationStepIndex: number | null;
  finding: Finding | null;
  /** Provenance label stored with the file, e.g. "Hauntproof output, not an HA result". */
  label: string | null;
  seed: number | null;
  /** Layout the trace was recorded on, when the file stores a valid one. */
  layout: Layout | null;
  /** Entity states before step 1, when the file stores them (e.g. lights off, lux sensor "5"). */
  initialStates: Record<string, string>;
}

const CHANNELS = new Set(["env", "sensor", "automation", "state", "timer"]);
const EVENTS = new Set(["EnvCommand", "SensorReport", "StateChanged", "TimerFired"]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function isStep(value: unknown): value is TraceStep {
  if (!isObject(value) || !isObject(value.event)) return false;
  if (typeof value.index !== "number" || typeof value.time !== "number" || !CHANNELS.has(value.channel as string) || !EVENTS.has(value.event.kind as string)) return false;
  if (value.effect !== undefined && (!isObject(value.effect) || typeof value.effect.entityId !== "string" || typeof value.effect.new !== "string")) return false;
  if (value.event.kind === "SensorReport" && (typeof value.event.entityId !== "string" || typeof value.event.value !== "number")) return false;
  if (value.event.kind === "StateChanged" && typeof value.event.entityId !== "string") return false;
  return true;
}

function isFinding(value: unknown): value is Finding {
  return isObject(value) && typeof value.ghostClass === "string" && isObject(value.violation) && typeof value.violation.stepIndex === "number"
    && isObject(value.counterexample) && Array.isArray(value.counterexample.trace);
}

/**
 * Accepts a golden file in one of the shapes the engine tests write:
 * `{ trace, finding?, violation?, label?, seed?, layout?, initialStates? }`
 * (the golden lux-loop file also carries `fixture`, `commands` and
 * `finalState`, which the hero does not need), or a `Finding` itself.
 * Returns null for anything else, or for a trace the replay could not show.
 */
export function parseHeroTrace(value: unknown): HeroTrace | null {
  if (!isObject(value)) return null;
  const finding = isFinding(value) ? value : isFinding(value.finding) ? value.finding : null;
  const trace = Array.isArray(value.trace) ? value.trace : finding?.counterexample.trace;
  if (!Array.isArray(trace) || !trace.every(isStep)) return null;
  const recordedViolation = isObject(value.violation) && typeof value.violation.stepIndex === "number" ? value.violation.stepIndex : null;
  const violationStepIndex = finding?.violation.stepIndex ?? recordedViolation;
  if (!checkTrace(trace, violationStepIndex ?? trace.length - 1).ok) return null;
  return {
    trace,
    violationStepIndex,
    // A finding is kept only when it describes this trace.
    finding: finding && finding.counterexample.trace.length === trace.length ? finding : null,
    label: typeof value.label === "string" ? value.label : null,
    seed: typeof value.seed === "number" ? value.seed : finding?.counterexample.seed ?? null,
    layout: value.layout === undefined || value.layout === null ? null : parseLayout(JSON.stringify(value.layout)),
    initialStates: isObject(value.initialStates)
      ? Object.fromEntries(Object.entries(value.initialStates).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
      : {},
  };
}

/** The light automations flip most often in the trace: the one the loop flips. */
export function flippedEntity(hero: HeroTrace): string | null {
  const counts = new Map<string, number>();
  for (const step of hero.trace) {
    if (step.effect && step.effect.entityId.startsWith("light.") && isAutomationFlipOf(step, step.effect.entityId)) {
      counts.set(step.effect.entityId, (counts.get(step.effect.entityId) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  for (const [entityId, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = entityId;
  return best;
}

/** Automation flips of `entityId` in the first `upTo + 1` steps, counted as the monitors count them. */
export function flipsUpTo(trace: readonly TraceStep[], entityId: string, upTo: number): number {
  let flips = 0;
  for (const step of trace.slice(0, upTo + 1)) if (isAutomationFlipOf(step, entityId)) flips += 1;
  return flips;
}

/** Most frames the hero shows in one pass, so each stays on screen long enough to read. */
export const MAX_HERO_FRAMES = 32;
/** One pass of the hero, as the design asks for a 6-second loop (05, Landing). */
export const HERO_LOOP_MS = 6000;
/** Share of the pass the last frame (the violation) stays on screen. */
export const HERO_HOLD_MS = 1200;

/**
 * Trace indexes the hero shows, in order: environment commands (except time
 * advances), sensor reports and state changes of entities on the floorplan
 * (a lux sensor's state change repeats its report, so only the report counts),
 * up to and including the violation (or the whole trace). When there are more
 * than `max`, an even subset is taken that keeps the first and last.
 */
export function heroFrames(hero: HeroTrace, layout: Layout, max = MAX_HERO_FRAMES): number[] {
  const onPlan = new Set(layout.areas.flatMap((area) => [...area.lights.map((light) => light.entityId), ...area.luxSensors, ...area.motionSensors, ...area.doors]));
  const luxSensors = new Set(layout.areas.flatMap((area) => area.luxSensors));
  const end = hero.violationStepIndex ?? hero.trace.length - 1;
  const visible = hero.trace.slice(0, end + 1).filter((step) => {
    if (step.index === end) return true;
    if (step.event.kind === "EnvCommand") return step.event.command.kind !== "Advance";
    if (step.event.kind === "SensorReport") return onPlan.has(step.event.entityId);
    return step.effect !== undefined && onPlan.has(step.effect.entityId) && !luxSensors.has(step.effect.entityId);
  }).map((step) => step.index);
  if (visible.length <= max) return visible;
  const picked = Array.from({ length: max }, (_, i) => visible[Math.round((i * (visible.length - 1)) / (max - 1))]);
  return [...new Set(picked)];
}

/** How long frame `position` of `count` stays on screen; the last one holds. */
export function heroFrameDelay(position: number, count: number): number {
  if (count <= 1) return HERO_LOOP_MS;
  if (position === count - 1) return HERO_HOLD_MS;
  return Math.round((HERO_LOOP_MS - HERO_HOLD_MS) / (count - 1));
}
