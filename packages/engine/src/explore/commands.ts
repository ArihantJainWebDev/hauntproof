/**
 * Command generation (Requirement 2; X-01, X-02, X-11, D-3).
 *
 * Each generated EnvCommand is wrapped in an fc.Command. Its `run` applies the command
 * through `applyAndCheck` and marks the model stopped when the Run ends; `check` then
 * skips every later command, so nothing has to throw to end a Run (D-3).
 *
 * The command kinds and their weights come from `weightedKinds(targets)`: a kind with no
 * valid target is left out (Requirement 2.4). Advance deltas come only from
 * ADVANCE_DELTAS (03 §3.4). `to_next_timer` has no precondition (X-02).
 */

import fc from "fast-check";
import type { EnvCommand } from "../types";
import { ADVANCE_DELTAS, COMMAND_WEIGHTS } from "./defaults";
import { applyAndCheck, createRunContext, finishRun, type RunContext, type RunEnv, type StopRule } from "./run";
import type { CommandTargets } from "./targets";

/** What fc.commands generates: an iterable of fast-check commands over our model and context. */
export type CommandSequence = Iterable<fc.Command<RunModel, RunContext>>;

export type CommandKind = keyof typeof COMMAND_WEIGHTS;

/** Kind order used for the weighted oneof. Fixed, so generation is deterministic. */
const KIND_ORDER: readonly CommandKind[] = ["Advance", "Motion", "SetAmbient", "Door", "ManualToggle", "Presence", "FireOpaque"];

export interface RunModel {
  stopped: boolean;
}

/** One EnvCommand as an fc.Command (D-3). */
export class EnvCmd implements fc.Command<RunModel, RunContext> {
  constructor(readonly command: EnvCommand) {}

  check(m: Readonly<RunModel>): boolean {
    return !m.stopped;
  }

  run(m: RunModel, ctx: RunContext): void {
    if (applyAndCheck(ctx, this.command)) m.stopped = true;
  }

  toString(): string {
    return describeCommand(this.command);
  }
}

function describeDelta(deltaMs: number | "to_next_timer"): string {
  if (deltaMs === "to_next_timer") return "next timer";
  if (deltaMs % 60_000 === 0) return `${deltaMs / 60_000}min`;
  if (deltaMs % 1_000 === 0) return `${deltaMs / 1_000}s`;
  return `${deltaMs}ms`;
}

/** Compact form, e.g. "SetAmbient(living,dark)", "Advance(30s)". */
export function describeCommand(c: EnvCommand): string {
  switch (c.kind) {
    case "Motion":
      return `Motion(${c.area},${c.on ? "on" : "off"})`;
    case "Presence":
      return `Presence(${c.person},${c.home ? "home" : "not_home"})`;
    case "Door":
      return `Door(${c.entityId},${c.open ? "open" : "closed"})`;
    case "SetAmbient":
      return `SetAmbient(${c.area},${c.level})`;
    case "ManualToggle":
      return `ManualToggle(${c.light})`;
    case "FireOpaque":
      return `FireOpaque(${c.automationId},${c.triggerIndex})`;
    case "Advance":
      return `Advance(${describeDelta(c.deltaMs)})`;
  }
}

/** The kinds that have at least one valid target, with their X-01 weights, in KIND_ORDER. */
export function weightedKinds(t: CommandTargets): Array<{ kind: CommandKind; weight: number }> {
  const available: Record<CommandKind, boolean> = {
    Advance: true,
    Motion: t.motionAreas.length > 0,
    SetAmbient: t.ambientAreas.length > 0,
    Door: t.doors.length > 0,
    ManualToggle: t.lights.length > 0,
    Presence: t.persons.length > 0,
    FireOpaque: t.opaque.length > 0,
  };
  return KIND_ORDER.filter((k) => available[k]).map((kind) => ({ kind, weight: COMMAND_WEIGHTS[kind] }));
}

function commandArbitrary(kind: CommandKind, t: CommandTargets): fc.Arbitrary<EnvCommand> {
  switch (kind) {
    case "Advance":
      return fc.constantFrom(...ADVANCE_DELTAS).map((deltaMs): EnvCommand => ({ kind: "Advance", deltaMs }));
    case "Motion":
      return fc
        .tuple(fc.constantFrom(...t.motionAreas), fc.boolean())
        .map(([area, on]): EnvCommand => ({ kind: "Motion", area, on }));
    case "SetAmbient":
      return fc
        .tuple(fc.constantFrom(...t.ambientAreas), fc.constantFrom("dark" as const, "dusk" as const, "day" as const))
        .map(([area, level]): EnvCommand => ({ kind: "SetAmbient", area, level }));
    case "Door":
      return fc
        .tuple(fc.constantFrom(...t.doors), fc.boolean())
        .map(([entityId, open]): EnvCommand => ({ kind: "Door", entityId, open }));
    case "ManualToggle":
      return fc.constantFrom(...t.lights).map((light): EnvCommand => ({ kind: "ManualToggle", light }));
    case "Presence":
      return fc
        .tuple(fc.constantFrom(...t.persons), fc.boolean())
        .map(([person, home]): EnvCommand => ({ kind: "Presence", person, home }));
    case "FireOpaque":
      return fc
        .constantFrom(...t.opaque)
        .map(({ automationId, triggerIndex }): EnvCommand => ({ kind: "FireOpaque", automationId, triggerIndex }));
  }
}

/** One weighted oneof over the available kinds (X-01), as fc.commands expects. */
export function commandArbitraries(t: CommandTargets): Array<fc.Arbitrary<EnvCmd>> {
  const options = weightedKinds(t).map(({ kind, weight }) => ({
    weight,
    arbitrary: commandArbitrary(kind, t).map((c) => new EnvCmd(c)),
  }));
  return [fc.oneof(...options)];
}

/**
 * Command sequences of at most `maxCommands` commands. `size: "max"` lets lengths range
 * up to `maxCommands` (fast-check's default size keeps them much shorter), so the
 * explored bound "up to K commands" is reached in practice. `replayPath` is only for
 * replay (X-05).
 *
 * The values are fast-check's own command wrappers, not EnvCmd objects, so their
 * EnvCommands are never read by iterating them. They are read by running them with
 * `runCommands`, which records each executed command in `ctx.applied` (D-11).
 */
export function commandsArbitrary(t: CommandTargets, maxCommands: number, replayPath?: string): fc.Arbitrary<CommandSequence> {
  return fc.commands(commandArbitraries(t), {
    maxCommands,
    size: "max",
    ...(replayPath !== undefined ? { replayPath } : {}),
  });
}

/**
 * Runs a generated command sequence through fc.modelRun on a fresh RunContext and ends
 * the Run (D-1, D-11). `ctx.applied` then holds exactly the commands that were executed,
 * in order, up to and including the one that stopped the Run.
 */
export function runCommands(env: RunEnv, simSeed: number, rule: StopRule, cmds: CommandSequence): RunContext {
  const ctx = createRunContext(env, simSeed, rule);
  const model: RunModel = { stopped: ctx.outcome.kind !== "open" };
  fc.modelRun(() => ({ model, real: ctx }), cmds);
  return finishRun(ctx);
}
