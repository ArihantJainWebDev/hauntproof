/**
 * A scripted test clock: returns `before` for the first `reads` reads and `after` from
 * then on, counting every read. Lets timeout tests pass the deadline at an exact point.
 */
export interface ScriptedClock {
  (): number;
  readonly reads: number;
}

export function scriptedClock(readsBeforeDeadline: number, before = 0, after = Number.MAX_SAFE_INTEGER): ScriptedClock {
  let reads = 0;
  const clock = (() => {
    reads += 1;
    return reads <= readsBeforeDeadline ? before : after;
  }) as ScriptedClock;
  Object.defineProperty(clock, "reads", { get: () => reads });
  return clock;
}
