/**
 * Public surface of the causal annotation (M6).
 * Source: .kiro/specs/causal-annotation/design.md, "Module layout".
 */
export { annotateCounterexample } from "./annotate";
export { ANNOTATION_VERSION } from "./types";
export type {
  AnnotateError,
  AnnotateInput,
  AnnotateResult,
  AutomationAnnotation,
  ConditionAnnotation,
  EdgeAnnotation,
  EffectAnnotation,
  EffectCause,
  FlipAnnotation,
  LuxChangeAnnotation,
  ReportAnnotation,
  ResponderAnnotation,
  StepAnnotation,
  StepWhat,
  TimerAnnotation,
  TraceAnnotation,
  UnmetResponseExplanation,
  ViolationExplanation,
} from "./types";
