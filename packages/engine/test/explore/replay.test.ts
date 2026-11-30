/**
 * Replay robustness (task 7.6). Property 11. Requirements 6.3, 12.4.
 */
import { describe, expect, it } from "vitest";
import { explore } from "../../src/explore/explore";
import { formatPath, parsePath } from "../../src/explore/path";
import { replay } from "../../src/explore/replay";
import type { Counterexample } from "../../src/types";
import { luxLoopIr, luxLoopLayout, pingPongIr, pingPongLayout } from "./helpers/houses";

function luxCounterexample(): Counterexample {
  const out = explore({ ir: luxLoopIr(), monitors: [], layout: luxLoopLayout() });
  if (!out.ok || out.result.findings.length === 0) throw new Error("expected a lux-loop finding");
  return out.result.findings[0]!.counterexample;
}

describe("Feature: explorer, Property 11: replay robustness (Req 6.3)", () => {
  const cex = luxCounterexample();
  const parts = parsePath(cex.path);
  if (!parts.ok) throw new Error("stored path does not parse");
  const base = { ir: luxLoopIr(), monitors: [], layout: luxLoopLayout() };

  it("replays the stored path", () => {
    expect(replay({ ...base, seed: cex.seed, path: cex.path }).ok).toBe(true);
  });

  it.each(["", "garbage", "fcx1|1", "fcx2|1|A|k", "fcx1|1:x|A|k", "fcx1|1|%ZZ|k"])("rejects the malformed path %j", (path) => {
    const r = replay({ ...base, seed: cex.seed, path });
    expect(r).toMatchObject({ ok: false, error: { code: "invalid_path" } });
  });

  it("rejects a changed counterexample path without throwing", () => {
    const changed = formatPath(`${parts.counterexamplePath}:7:7:7`, parts.replayPath, parts.key);
    const r = replay({ ...base, seed: cex.seed, path: changed });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(["invalid_path", "replay_mismatch"]).toContain(r.error.code);
  });

  it("gives replay_mismatch for a path with another violation key", () => {
    const other = formatPath(parts.counterexamplePath, parts.replayPath, "spec:0@light.nowhere");
    expect(replay({ ...base, seed: cex.seed, path: other })).toMatchObject({ ok: false, error: { code: "replay_mismatch" } });
  });

  it("does not throw for a valid path with other inputs", () => {
    const r = replay({ ir: pingPongIr(), monitors: [], layout: pingPongLayout(), seed: cex.seed, path: cex.path });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(["invalid_path", "replay_mismatch"]).toContain(r.error.code);
  });

  it("does not throw for a different seed", () => {
    const r = replay({ ...base, seed: cex.seed + 1, path: cex.path });
    if (!r.ok) expect(["invalid_path", "replay_mismatch"]).toContain(r.error.code);
  });
});
