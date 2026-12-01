/**
 * Builders for annotation tests: a house from inline YAML, a layout area, and a
 * counterexample made from real simulator output (Hauntproof output, not an HA result).
 */

import { createEnvironmentModel, DEFAULT_ASSUMPTIONS } from "../../../src/env";
import { parseAutomations } from "../../../src/parse";
import { simulate } from "../../../src/sim";
import type { Area, Assumptions, Counterexample, EnvCommand, IR, Layout, TraceStep, Violation } from "../../../src/types";
import type { AnnotateInput } from "../../../src/annotate/types";

export function irFrom(yaml: string): IR {
  const ir = parseAutomations(yaml);
  const errors = ir.diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) throw new Error(`test YAML has errors: ${errors.map((d) => d.message).join("; ")}`);
  return ir;
}

export function area(id: string, parts: Partial<Omit<Area, "id">> = {}): Area {
  return {
    id,
    name: parts.name ?? id,
    lights: parts.lights ?? [],
    luxSensors: parts.luxSensors ?? [],
    motionSensors: parts.motionSensors ?? [],
    doors: parts.doors ?? [],
  };
}

export interface RunSpec {
  ir: IR;
  layout: Layout;
  commands: EnvCommand[];
  seed?: number;
  assumptions?: Assumptions;
  initialStates?: Record<string, string>;
  /** Defaults to a synthetic oscillation violation at the last step. */
  violation?: (trace: TraceStep[]) => Violation;
}

export function syntheticViolation(trace: readonly TraceStep[]): Violation {
  const last = trace[trace.length - 1];
  return {
    sentence: "Built-in oscillation monitor: synthetic test violation",
    monitor: "oscillation",
    stepIndex: Math.max(0, trace.length - 1),
    time: last?.time ?? 0,
  };
}

/** A step's line without the violating-step suffix, for tests that use the synthetic violation. */
export function baseLine(step: { line: string; violation?: unknown }): string {
  const k = step.line.indexOf(" Violates the rule: ");
  return step.violation !== undefined && k >= 0 ? step.line.slice(0, k) : step.line;
}

/** Simulates the commands like the explorer does and wraps the trace as a counterexample. */
export function inputFor(spec: RunSpec): AnnotateInput {
  const assumptions = spec.assumptions ?? { ...DEFAULT_ASSUMPTIONS };
  const model = createEnvironmentModel(spec.layout, assumptions);
  if (!model.ok) throw new Error(`createEnvironmentModel failed: ${JSON.stringify(model.error)}`);
  const seed = spec.seed ?? 42;
  const result = simulate(spec.ir, spec.commands, {
    seed,
    layout: spec.layout,
    bounds: { cascadeBound: assumptions.cascadeBound, horizonMs: assumptions.horizonMs },
    environment: model.model,
    ...(spec.initialStates !== undefined ? { initialStates: { ...spec.initialStates } } : {}),
  });
  if (result.last !== undefined && !result.last.ok) throw new Error(`simulate failed: ${JSON.stringify(result.last.error)}`);
  const trace = result.trace;
  const counterexample: Counterexample = {
    seed,
    path: "",
    commands: spec.commands,
    trace,
    violation: (spec.violation ?? syntheticViolation)(trace),
    assumptions,
  };
  return {
    ir: spec.ir,
    layout: spec.layout,
    counterexample,
    ...(spec.initialStates !== undefined ? { initialStates: spec.initialStates } : {}),
  };
}
