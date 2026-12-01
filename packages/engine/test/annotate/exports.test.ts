/**
 * Public entry point (task 3.4). Requirement 13.4.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ANNOTATION_VERSION,
  annotateCounterexample,
  type AnnotateError,
  type AnnotateInput,
  type AnnotateResult,
  type AutomationAnnotation,
  type ConditionAnnotation,
  type EdgeAnnotation,
  type EffectAnnotation,
  type EffectCause,
  type FlipAnnotation,
  type LuxChangeAnnotation,
  type ReportAnnotation,
  type ResponderAnnotation,
  type StepAnnotation,
  type StepWhat,
  type TimerAnnotation,
  type TraceAnnotation,
  type UnmetResponseExplanation,
  type ViolationExplanation,
} from "@hauntproof/engine";

describe("@hauntproof/engine exports the annotator (Req 13.4)", () => {
  it("exports annotateCounterexample and ANNOTATION_VERSION", () => {
    expect(typeof annotateCounterexample).toBe("function");
    expect(ANNOTATION_VERSION).toBe(1);
  });
  it("exports the annotation types", () => {
    expectTypeOf(annotateCounterexample).parameter(0).toEqualTypeOf<AnnotateInput>();
    expectTypeOf(annotateCounterexample).returns.toEqualTypeOf<AnnotateResult>();
    expectTypeOf<TraceAnnotation["steps"][number]>().toEqualTypeOf<StepAnnotation>();
    expectTypeOf<StepAnnotation["what"]>().toEqualTypeOf<StepWhat>();
    expectTypeOf<NonNullable<StepAnnotation["automation"]>>().toEqualTypeOf<AutomationAnnotation>();
    expectTypeOf<AutomationAnnotation["conditions"][number]>().toEqualTypeOf<ConditionAnnotation>();
    expectTypeOf<NonNullable<StepAnnotation["effect"]>>().toEqualTypeOf<EffectAnnotation>();
    expectTypeOf<EffectAnnotation["cause"]>().toEqualTypeOf<EffectCause>();
    expectTypeOf<StepAnnotation["lux"][number]>().toEqualTypeOf<LuxChangeAnnotation>();
    expectTypeOf<NonNullable<StepAnnotation["report"]>>().toEqualTypeOf<ReportAnnotation>();
    expectTypeOf<NonNullable<StepAnnotation["edge"]>>().toEqualTypeOf<EdgeAnnotation>();
    expectTypeOf<NonNullable<StepAnnotation["flips"]>>().toEqualTypeOf<FlipAnnotation>();
    expectTypeOf<Extract<StepWhat, { kind: "timer" }>["timer"]>().toEqualTypeOf<TimerAnnotation>();
    expectTypeOf<TraceAnnotation["violation"]>().toEqualTypeOf<ViolationExplanation>();
    expectTypeOf<NonNullable<TraceAnnotation["unmetResponse"]>>().toEqualTypeOf<UnmetResponseExplanation>();
    expectTypeOf<UnmetResponseExplanation["responders"][number]>().toEqualTypeOf<ResponderAnnotation>();
    expectTypeOf<Extract<AnnotateResult, { ok: false }>["error"]>().toEqualTypeOf<AnnotateError>();
  });
});
