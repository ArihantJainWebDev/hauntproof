export { ANNOTATION_VERSION, annotateCounterexample } from "./annotate";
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
} from "./annotate";
export { areaLux, createEnvironmentModel, DEFAULT_ASSUMPTIONS, effectiveContribution } from "./env";
export type { CreateEnvironmentResult, EnvError, EnvironmentModel, LightContribution } from "./env";
export {
  createLoopCheck,
  DEFAULT_BUDGET,
  ENGINE_VERSION,
  explore,
  isLoopCheckViolation,
  LOOP_CHECK_MIN_FLIPS,
  LOOP_CHECK_SENTENCE_PREFIX,
  replay,
} from "./explore";
export type {
  ExploreError,
  ExploreInput,
  ExploreOptions,
  ExploreProgress,
  ExploreResult,
  ExploreStats,
  LoopCheck,
  ReplayInput,
  ReplayResult,
  ViolationKey,
} from "./explore";
export { FIX_INTERNAL_ERROR_PREFIX, proposeFixes, reverifyFix } from "./fix";
export type {
  FixError,
  FixInput,
  FixProgress,
  FixProposal,
  FixReport,
  FixTarget,
  NotApplicable,
  ProposalEntry,
  ProposeResult,
  ReverifyResult,
  TemplateName,
} from "./fix";
export { parseAutomations } from "./parse";
export {
  AOrdFifo,
  createSimulator,
  DEFAULT_CASCADE_BOUND,
  DEFAULT_HORIZON_MS,
  simulate,
} from "./sim";
export type {
  ApplyResult,
  EnvContext,
  EnvironmentPort,
  OrderingPolicy,
  QuiescentOutcome,
  ReportHandle,
  RunawayOutcome,
  SimError,
  SimSnapshot,
  SimulationResult,
  Simulator,
  SimulatorOptions,
  SimWarning,
} from "./sim";
export {
  collectKnownEntities,
  createMonitorRunner,
  ghostClassOf,
  OSCILLATION_MAX_FLIPS,
  OSCILLATION_WINDOW_MS,
  parseHouseSpec,
  printMonitor,
  runMonitors,
} from "./spec";
export type {
  FeedResult,
  KnownEntities,
  MonitorOptions,
  MonitorResult,
  MonitorRunner,
} from "./spec";
export type * from "./types";
