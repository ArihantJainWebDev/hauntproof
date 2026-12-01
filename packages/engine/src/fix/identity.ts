/**
 * Ghost_Identity (Requirements 11.1, 11.2; F-17).
 * Source: .kiro/specs/fix-and-reverify/design.md, "Data Models" (Ghost_Identity) and the
 * module table ("identity.ts").
 *
 * Rule (F-17): a Ghost_Identity is the pair (ghost class, entity), for every ghost class.
 * Two identities are equal exactly when both fields are equal. The explorer's monitor key
 * (`spec:<i>`, `oscillation`, `loop`, `runaway`) is not part of the identity. For a
 * poltergeist this is what makes a slowed loop, which the explorer keys `loop@<entity>`,
 * the same ghost as the original `spec:<i>@<entity>` or `oscillation@<entity>` (11.2).
 * For the other classes it means two monitors of the same class on the same entity (for
 * example two Invariant sentences forbidding `light.hallway` off under different guards)
 * share one identity. This is the one place M7 widens the explorer's key equality.
 *
 * The entity follows the explorer key table (`src/explore/keys.ts`): Stability entityId,
 * Invariant forbidden entityId, Response required entityId, oscillation and loop check
 * the flipping entity, runaway the sorted ","-joined automation ids.
 *
 * Inputs:
 * - A `Finding.id` is `<ghostClass>:<monitorKey>@<entity>` (`src/explore/findings.ts`,
 *   `keyString`). The class is the text before the first `:`, the entity the text after
 *   the first `@`. A monitor key never contains `@`, an entity id never contains `@`, so
 *   the first `@` is the separator even when a runaway's automation ids contain `@`.
 * - A `Violation` has no entity, so its identity uses `ghostClassOf` and `entityOf` with
 *   the trace. A loop-check violation (`isLoopCheckViolation`) is encoded as
 *   `monitor: "oscillation"` and its `stepIndex` is the flip that crossed the threshold,
 *   so its entity is that step's effect entity unless the caller passes the loop check's
 *   own entity (`LoopCheck.entities()`).
 * - A key string from `RunContext.rejectedKeys` is `<monitorKey>@<entity>`; its class comes
 *   from the monitor key and the monitors list.
 *
 * Malformed input returns `null` (no throw):
 * - `parseFindingId`: no `:` before the first `@`, an unknown ghost class, an empty
 *   monitor key, or an empty entity.
 * - `identityOfFinding`: the id parses to a class other than `Finding.ghostClass`; or the
 *   id does not parse and the violation-based identity is null or has another class.
 * - `identityOfViolation`: the entity cannot be determined (`entityOf` returns "", for
 *   example a runaway violation without `runawayIds`, or a step index outside the trace).
 * - `identityOfKeyString`: no `@`, an empty entity, an unknown monitor key, or a
 *   `spec:<i>` index that is not an index of `monitors`.
 *
 * Pure: no clock, no randomness, no throw, no catch.
 */

import { entityOf, type KeyExtra, type ViolationSource } from "../explore/keys";
import { isLoopCheckViolation } from "../explore/loopCheck";
import { ghostClassOf } from "../spec/ghost";
import type { Finding, GhostClass, Monitor, TraceStep, Violation } from "../types";

export interface GhostIdentity {
  ghostClass: GhostClass;
  entity: string;
}

/** A parsed `Finding.id`. `monitorKey` is informational; it is not part of the identity. */
export interface ParsedFindingId extends GhostIdentity {
  monitorKey: string;
}

const GHOST_CLASSES: Readonly<Record<GhostClass, true>> = Object.freeze({
  poltergeist: true,
  phantom: true,
  runaway: true,
  unmet_response: true,
});

function isGhostClass(s: string): s is GhostClass {
  return Object.prototype.hasOwnProperty.call(GHOST_CLASSES, s);
}

/** `<ghostClass>:<monitorKey>@<entity>`, or `null` when malformed. */
export function parseFindingId(id: string): ParsedFindingId | null {
  const at = id.indexOf("@");
  if (at < 0) return null;
  const head = id.slice(0, at);
  const entity = id.slice(at + 1);
  const colon = head.indexOf(":");
  if (colon < 0) return null;
  const ghostClass = head.slice(0, colon);
  const monitorKey = head.slice(colon + 1);
  if (!isGhostClass(ghostClass) || monitorKey === "" || entity === "") return null;
  return { ghostClass, monitorKey, entity };
}

/**
 * The entity of a finding: the text after the first `@` of its id, else `entityOf` on its
 * violation and counterexample trace (runner source), else `null`. This is the rule
 * `oscillatingEntityOf` (templates/oscillation.ts) has used since task 4.7; it reads no
 * class, so it is defined for every finding.
 */
export function findingEntity(finding: Finding): string | null {
  const at = finding.id.indexOf("@");
  if (at >= 0 && at + 1 < finding.id.length) return finding.id.slice(at + 1);
  const entity = entityOf(finding.violation, "runner", finding.counterexample.trace);
  return entity === "" ? null : entity;
}

export interface ViolationIdentityOptions {
  /**
   * The explorer source of the violation. Default: `"runaway"` for `runaway_loop`,
   * `"loop"` for a loop-check violation, else `"runner"`.
   */
  source?: ViolationSource;
  /** The loop check's entity. Default for source `"loop"`: `trace[v.stepIndex].effect.entityId`. */
  loopEntity?: string;
  /** Required for a runaway: the runaway's involved automation ids. */
  runawayIds?: readonly string[];
}

function defaultSource(v: Violation): ViolationSource {
  if (v.monitor === "runaway_loop") return "runaway";
  if (isLoopCheckViolation(v)) return "loop";
  return "runner";
}

/** Ghost_Identity of a violation through `ghostClassOf` and the explorer key table. */
export function identityOfViolation(
  v: Violation,
  trace: readonly TraceStep[],
  options: ViolationIdentityOptions = {},
): GhostIdentity | null {
  const source = options.source ?? defaultSource(v);
  const extra: KeyExtra = {};
  if (source === "loop") {
    const loopEntity = options.loopEntity ?? trace[v.stepIndex]?.effect?.entityId;
    if (loopEntity !== undefined) extra.loopEntity = loopEntity;
  }
  if (options.runawayIds !== undefined) extra.runawayIds = options.runawayIds;
  const entity = entityOf(v, source, trace, extra);
  if (entity === "") return null;
  return { ghostClass: ghostClassOf(v), entity };
}

/**
 * Ghost_Identity of a finding, from its id. When the id does not parse, from its violation
 * and counterexample trace (runaway ids from `involvedAutomationIds`). `null` when the
 * result's class disagrees with `Finding.ghostClass`.
 */
export function identityOfFinding(finding: Finding): GhostIdentity | null {
  const parsed = parseFindingId(finding.id);
  if (parsed !== null) {
    return parsed.ghostClass === finding.ghostClass ? { ghostClass: parsed.ghostClass, entity: parsed.entity } : null;
  }
  const fromViolation = identityOfViolation(finding.violation, finding.counterexample.trace, {
    runawayIds: finding.involvedAutomationIds,
  });
  if (fromViolation === null || fromViolation.ghostClass !== finding.ghostClass) return null;
  return fromViolation;
}

/** Ghost class of the monitor at `index`, or `null` when there is none. */
function monitorClass(monitors: readonly Monitor[], index: number): GhostClass | null {
  const monitor = monitors[index];
  if (monitor === undefined) return null;
  return ghostClassOf({ sentence: "", monitor, stepIndex: 0, time: 0 });
}

const SPEC_KEY = /^spec:(0|[1-9][0-9]*)$/;

/**
 * Ghost_Identity of an explorer key string `<monitorKey>@<entity>` (for example an entry
 * of `RunContext.rejectedKeys`). `loop` and `oscillation` are poltergeists, `runaway` is a
 * runaway, `spec:<i>` takes the class of `monitors[i]`.
 */
export function identityOfKeyString(key: string, monitors: readonly Monitor[]): GhostIdentity | null {
  const at = key.indexOf("@");
  if (at < 0) return null;
  const monitorKey = key.slice(0, at);
  const entity = key.slice(at + 1);
  if (entity === "") return null;
  if (monitorKey === "loop" || monitorKey === "oscillation") return { ghostClass: "poltergeist", entity };
  if (monitorKey === "runaway") return { ghostClass: "runaway", entity };
  const spec = SPEC_KEY.exec(monitorKey);
  if (spec === null) return null;
  const ghostClass = monitorClass(monitors, Number(spec[1]));
  return ghostClass === null ? null : { ghostClass, entity };
}

/** F-17 equality: same ghost class and same entity. */
export function sameIdentity(a: GhostIdentity, b: GhostIdentity): boolean {
  return a.ghostClass === b.ghostClass && a.entity === b.entity;
}

/**
 * A string form for sets and maps: `<ghostClass>@<entity>`. Injective, because a ghost
 * class never contains `@`.
 */
export function identityString(i: GhostIdentity): string {
  return `${i.ghostClass}@${i.entity}`;
}
