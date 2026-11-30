import type { Action, Budget, Condition, IR, Trigger } from "@hauntproof/engine";

export interface DiagnosticsInput {
  engineVersion: string;
  budget: Budget;
  message: string;
  buildMode: string;
  /** Workspace data, used only to redact it from the error message. */
  ir: IR;
  yaml: string;
  spec: string;
}

export const REDACTED = "[redacted]";
export const WITHHELD = "[withheld: the message contained workspace data]";

/** Anything shaped like `domain.object_id`, in any script. */
const ENTITY_LIKE = /[\p{L}\p{N}_]+\.[\p{L}\p{N}_]+/gu;

function conditionEntities(condition: Condition): string[] {
  switch (condition.kind) {
    case "state":
    case "numeric_state":
      return [condition.entityId];
    case "and":
    case "or":
    case "not":
      return condition.conditions.flatMap(conditionEntities);
    case "opaque":
      return [];
  }
}

const triggerEntities = (trigger: Trigger) => (trigger.kind === "opaque" ? [] : trigger.entityIds);
const actionEntities = (action: Action) => (action.kind === "service" ? action.entityIds : []);

/** Every string from the workspace that must not leave the browser in a bug report. */
export function sensitiveTokens(ir: IR, yaml: string, spec: string): string[] {
  const tokens = new Set<string>();
  const add = (value: string | undefined) => {
    const trimmed = value?.trim();
    if (trimmed) tokens.add(trimmed);
  };
  for (const automation of ir.automations) {
    add(automation.id);
    add(automation.alias);
    automation.triggers.flatMap(triggerEntities).forEach(add);
    automation.conditions.flatMap(conditionEntities).forEach(add);
    automation.actions.flatMap(actionEntities).forEach(add);
  }
  for (const text of [yaml, spec]) {
    text.split("\n").forEach(add);
    for (const match of text.matchAll(ENTITY_LIKE)) add(match[0]);
  }
  return [...tokens].sort((a, b) => b.length - a.length);
}

/** Removes workspace data from an error message. If any remains, the message is withheld. */
export function redact(message: string, tokens: readonly string[]): string {
  let out = message;
  for (const token of tokens) out = out.split(token).join(REDACTED);
  return tokens.some((token) => out.includes(token)) ? WITHHELD : out;
}

/**
 * The copyable text for "The séance was interrupted". It carries the engine
 * version, the budget, the redacted error message and the build mode, and no
 * YAML, spec text, entity IDs or automation IDs.
 */
export function diagnosticsBlob(input: DiagnosticsInput): string {
  const { budget } = input;
  return [
    "Hauntproof séance diagnostics",
    `engine: ${input.engineVersion}`,
    `build: ${input.buildMode}`,
    `budget: numRuns=${budget.numRuns} maxCommands=${budget.maxCommands} timeoutMs=${budget.timeoutMs} seed=${budget.seed}`,
    `error: ${redact(input.message, sensitiveTokens(input.ir, input.yaml, input.spec))}`,
  ].join("\n");
}
