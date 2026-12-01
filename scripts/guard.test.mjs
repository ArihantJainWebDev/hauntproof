/**
 * Fixed-example tests for scripts/guard.mjs (the guard-secrets-and-kiro PreToolUse hook).
 * Run with `node --test scripts/`. Payload shapes are the ones Kiro IDE sends (see guard.mjs).
 *
 * The token-like fixture is assembled at runtime, so this file contains no literal that a
 * secret scanner (or the guard itself, when this file is written) would flag.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BLOCK_EXIT_CODE, checkEvent, rootGitignoreKiroLines } from "./guard.mjs";

const ROOT = path.resolve("/repo");
const GUARD = fileURLToPath(new URL("./guard.mjs", import.meta.url));

/** A JWT-shaped string with a made-up header, payload and signature (not a real token). */
const fakeJwt = () =>
  ["eyJ" + "hbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", "eyJ" + "pc3MiOiJmYWtlLWZvci10ZXN0cyJ9", "c2lnbmF0dXJlLW5vdC1yZWFsLWF0LWFsbA"].join(".");

const fsWrite = (file, text) => ({
  hook_event_name: "PreToolUse",
  cwd: ROOT,
  session_id: "test",
  tool_name: "fs_write",
  tool_input: { path: path.join(ROOT, file), text },
});

const strReplace = (file, oldStr, newStr) => ({
  hook_event_name: "PreToolUse",
  cwd: ROOT,
  session_id: "test",
  tool_name: "str_replace",
  tool_input: { path: path.join(ROOT, file), oldStr, newStr, replace_all: false },
});

const CURRENT_GITIGNORE = "node_modules/\n.env\n.env.*\n!.env.example\n# NOTE: .kiro/ must NOT be ignored\n";
const readGitignore = (abs) => (path.basename(abs) === ".gitignore" ? CURRENT_GITIGNORE : undefined);

describe("guard: .env files", () => {
  it("blocks a write to .env", () => {
    const r = checkEvent(fsWrite(".env", "HA_URL=http://localhost:8123\n"));
    assert.equal(r.blocked, true);
    assert.match(r.reasons.join("\n"), /\.env/);
  });

  it("blocks .env.* in a subdirectory", () => {
    assert.equal(checkEvent(fsWrite("validation/.env.local", "X=1\n")).blocked, true);
  });

  it("allows .env.example", () => {
    assert.deepEqual(checkEvent(fsWrite(".env.example", "HA_URL=\nHA_TOKEN=\n")), { blocked: false, reasons: [] });
  });
});

describe("guard: token-like content", () => {
  it("blocks a JWT-shaped string (Home Assistant long-lived tokens are JWTs)", () => {
    const r = checkEvent(fsWrite("validation/driver.ts", `const token = "${fakeJwt()}";\n`));
    assert.equal(r.blocked, true);
    assert.match(r.reasons.join("\n"), /JWT/);
  });

  it("blocks a token introduced through str_replace newStr", () => {
    assert.equal(checkEvent(strReplace("a.ts", "TOKEN_HERE", fakeJwt())).blocked, true);
  });

  it("allows removing a token (it is only in oldStr)", () => {
    assert.equal(checkEvent(strReplace("a.ts", fakeJwt(), "process.env.HA_TOKEN")).blocked, false);
  });

  it("allows normal code", () => {
    const code = [
      'import { parseAutomations } from "@hauntproof/engine";',
      "const token = process.env.HA_TOKEN;",
      'const header = { Authorization: `Bearer ${token}` };',
      "export const lux = (a: number, b: number) => a + b * 350;",
      "",
    ].join("\n");
    assert.deepEqual(checkEvent(fsWrite("validation/src/driver.ts", code)), { blocked: false, reasons: [] });
  });
});

describe("guard: .gitignore and .kiro", () => {
  it("blocks a .gitignore edit that adds .kiro", () => {
    const r = checkEvent(strReplace(".gitignore", "node_modules/\n", "node_modules/\n.kiro/\n"), { readFile: readGitignore });
    assert.equal(r.blocked, true);
    assert.match(r.reasons.join("\n"), /\.kiro\//);
  });

  it("blocks a full .gitignore rewrite that ignores every dotfile", () => {
    assert.equal(checkEvent(fsWrite(".gitignore", "node_modules/\n.*\n")).blocked, true);
  });

  it("allows a .gitignore edit that does not touch .kiro (the comment mentioning .kiro is fine)", () => {
    const r = checkEvent(strReplace(".gitignore", "node_modules/\n", "node_modules/\n*.log\n"), { readFile: readGitignore });
    assert.deepEqual(r, { blocked: false, reasons: [] });
  });

  it("recognises the patterns that hit .kiro", () => {
    for (const p of [".kiro", ".kiro/", "/.kiro", "**/.kiro", ".kiro/**", ".kiro/hooks/", ".k*", ".kir?", "*", ".*", "**"]) {
      assert.deepEqual(rootGitignoreKiroLines(p), [p], p);
    }
    for (const p of ["# .kiro", "!.kiro", "*.log", ".env.*", "dist/", ".vitest/", "node_modules/"]) {
      assert.deepEqual(rootGitignoreKiroLines(p), [], p);
    }
  });
});

describe("guard: input handling", () => {
  it("blocks input that is not a JSON object (fail closed)", () => {
    assert.equal(checkEvent(undefined).blocked, true);
    assert.equal(checkEvent([]).blocked, true);
  });

  it("as a process: exit 2 with the reason on stderr for .env, exit 0 for normal code", () => {
    const blocked = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(fsWrite(".env", "X=1\n")), encoding: "utf8" });
    assert.equal(blocked.status, BLOCK_EXIT_CODE);
    assert.match(blocked.stderr, /guard-secrets-and-kiro blocked this write/);

    const allowed = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(fsWrite("a.ts", "export {};\n")), encoding: "utf8" });
    assert.equal(allowed.status, 0);
    assert.equal(allowed.stderr, "");

    const garbage = spawnSync(process.execPath, [GUARD], { input: "not json", encoding: "utf8" });
    assert.equal(garbage.status, BLOCK_EXIT_CODE);
  });
});
