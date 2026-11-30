/**
 * Replay-path format (task 1.10). Requirements 6.1, 6.3 (X-05).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatPath, parsePath, readReplayPath } from "../../src/explore/path";

describe("formatPath / parsePath (X-05)", () => {
  it.each<[string, string, string]>([
    ["12:3:0", "AAB:F", "spec:0@light.living"],
    ["0", "", "oscillation@light.a|b"],
    ["5:1", "x|y:z%", "runaway@a0,a1"],
    ["7", "Ã©", "loop@light.küche ☃"],
  ])("round-trips %j / %j / %j", (cex, replayPath, key) => {
    const path = formatPath(cex, replayPath, key);
    expect(path.startsWith("fcx1|")).toBe(true);
    expect(path.split("|")).toHaveLength(4);
    expect(parsePath(path)).toEqual({ ok: true, counterexamplePath: cex, replayPath, key });
  });

  it.each<[string, string]>([
    ["missing prefix", "12:3|AAB|spec:0@x"],
    ["wrong version", "fcx2|12|AAB|spec:0@x"],
    ["too few parts", "fcx1|12|AAB"],
    ["too many parts", "fcx1|12|AAB|k|extra"],
    ["non-numeric counterexample path", "fcx1|12%3Ax%3A3|AAB|k"],
    ["empty counterexample path", "fcx1||AAB|k"],
    ["bad percent escape", "fcx1|12|A%ZZ|k"],
    ["truncated escape", "fcx1|12|A%4|k"],
    ["invalid UTF-8 escape", "fcx1|12|%C3|k"],
    ["overlong UTF-8 escape", "fcx1|12|%C0%AF|k"],
    ["empty key", "fcx1|12|AAB|"],
    ["empty string", ""],
  ])("rejects %s with a reason and does not throw", (_name, path) => {
    const parsed = parsePath(path);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason.length).toBeGreaterThan(0);
  });
});

// A toy fc.commands model: each command adds its number; the property fails at 100.
interface Model {
  stopped: boolean;
}
interface Real {
  sum: number;
  executed: number[];
}
class Add implements fc.Command<Model, Real> {
  constructor(readonly n: number) {}
  check(m: Readonly<Model>): boolean {
    return !m.stopped;
  }
  run(m: Model, r: Real): void {
    r.sum += this.n;
    r.executed.push(this.n);
    if (r.sum >= 100) m.stopped = true;
  }
  toString(): string {
    return `Add(${this.n})`;
  }
}

function property(log: number[][], replayPath?: string) {
  const arb = fc.commands(
    [fc.integer({ min: 0, max: 30 }).map((n) => new Add(n))],
    replayPath === undefined ? { maxCommands: 20 } : { maxCommands: 20, replayPath },
  );
  return fc.property(arb, (cmds) => {
    const model: Model = { stopped: false };
    const real: Real = { sum: 0, executed: [] };
    fc.modelRun(() => ({ model, real }), cmds);
    log.push(real.executed);
    return !model.stopped;
  });
}

describe("readReplayPath: format pin for fast-check 4.11.0 (X-05)", () => {
  it("reads the replay path from a real counterexample and replays exactly that case", () => {
    const seed = 42;
    const details = fc.check(property([]), { seed, numRuns: 300 });
    expect(details.failed).toBe(true);
    const text = String(details.counterexample![0]);
    const replayPath = readReplayPath(text);
    expect(replayPath).toBeDefined();
    expect(replayPath!.length).toBeGreaterThan(0);

    // The shrunk case, re-executed directly.
    const expected: number[] = [];
    {
      const model: Model = { stopped: false };
      const real: Real = { sum: 0, executed: expected };
      fc.modelRun(() => ({ model, real }), details.counterexample![0]);
    }

    const log: number[][] = [];
    const replayed = fc.check(property(log, replayPath), {
      seed,
      path: details.counterexamplePath!,
      numRuns: 300,
      endOnFailure: true,
    });
    expect(replayed.failed).toBe(true);
    expect(log).toEqual([expected]);
  });

  it("returns undefined when the text has no replay path", () => {
    expect(readReplayPath("Add(1),Add(2)")).toBeUndefined();
  });
});
