import type {
  Assumptions,
  Budget,
  Diagnostic,
  ExploredBound,
  FixProgress,
  FixReport,
  IR,
  InvestigationResult,
  Layout,
  ProposalEntry,
  TemplateName,
  TraceAnnotation,
} from "@hauntproof/engine";
import type { FixRequestPayload } from "../worker/protocol";

/** M6 step explanations per finding id: the annotation, or why there is none. A finding missing here has none either. */
export type AnnotationMap = Readonly<Record<string, { ok: true; annotation: TraceAnnotation } | { ok: false; reason: string }>>;

/** Wraps `parseAutomations`. The parser never throws, so callers add no catch. */
export interface ParserService {
  parse(text: string): IR;
}

/** What a house spec is checked against: entity IDs must exist in the IR or the layout. */
export interface SpecCheckContext {
  ir: IR;
  layout: Layout | null;
}

/** House-spec checking. The production adapter runs the EARS engine (M5). */
export interface SpecCheckService {
  check(text: string, context: SpecCheckContext): Promise<Diagnostic[]>;
  /** True when every diagnostic this service returns is scripted mock data. */
  isMock: boolean;
}

export type InvestigationEvent =
  | { kind: "progress"; sequences: number; elapsedMs: number }
  | { kind: "done"; result: InvestigationResult; annotations?: AnnotationMap }
  | { kind: "timeout"; bound: ExploredBound; assumptions: Assumptions }
  | { kind: "failed"; message: string };

/** Per-run options beyond the budget. */
export interface RunOptions {
  /** False switches the environment model off (room physics: lights no longer change lux). Default true. */
  environment?: boolean;
}

export interface InvestigationHandle {
  cancel(): void;
}

export interface InvestigationService {
  available: boolean;
  /** Visible reason shown next to the disabled séance button when `available` is false. */
  unavailableReason?: string;
  isMock: boolean;
  engineVersion: string;
  /** `layout` is the parsed layout.json, or null when none is loaded; the engine needs one to model rooms. */
  start(ir: IR, spec: string, layout: Layout | null, budget: Budget, onEvent: (event: InvestigationEvent) => void, options?: RunOptions): InvestigationHandle;
}

/** Everything one fix check needs, taken from a single séance (see FixRequestPayload). */
export type FixRequest = FixRequestPayload;
/**
 * The stream of one fix check: the proposals, then progress and one report or failure
 * per applicable template, then `done`. `failed` ends the check early (worker crash,
 * engine error, or an input the engine rejects).
 */
export type FixEvent =
  | { kind: "proposals"; entries: ProposalEntry[] }
  | { kind: "progress"; templateName: TemplateName; progress: FixProgress }
  | { kind: "report"; templateName: TemplateName; report: FixReport }
  | { kind: "template-failed"; templateName: TemplateName; message: string }
  | { kind: "done" }
  | { kind: "failed"; message: string };
export interface FixHandle {
  cancel(): void;
}
/** Proposes the M7 fix templates for one finding and re-verifies each applicable one. */
export interface FixService {
  available: boolean;
  unavailableReason?: string;
  isMock: boolean;
  /** Starting a new check supersedes the previous one; nothing from it is delivered afterwards. */
  start(request: FixRequest, onEvent: (event: FixEvent) => void): FixHandle;
}

/**
 * Development-only controls for the scripted mock investigation. Absent in the
 * production build, so the scenario names never reach production assets.
 */
export interface MockControls {
  /** The HP_MOCK_MARKER string, carried at runtime so the build-output scan can find mock code. */
  marker: string;
  scenarios: readonly string[];
  getScenario(): string;
  setScenario(scenario: string): void;
}

export interface Services {
  parser: ParserService;
  specCheck: SpecCheckService;
  investigation: InvestigationService;
  fix: FixService;
  mockControls?: MockControls;
}
