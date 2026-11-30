/// <reference types="node" />
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadYaml } from "../../src/parse/yamlDocument";

const UNKNOWN_TAG = /unknown tag/i;

function valueOf(yaml: string) {
  const r = loadYaml(yaml);
  return { ...r, v: (r.value as { k: unknown }).k };
}

describe("custom tags (Req 4.1-4.6)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const fixed: Array<[string, string]> = [
    ["!secret", "!secret my_password"],
    ["!include", "!include some/missing/file.yaml"],
    ["!input", "!input motion_sensor"],
    ["!env_var", "!env_var HAUNTPROOF_TEST_VAR"],
  ];

  it.each(fixed)("%s yields a Stub, a 'stubbed' diagnostic and no unknown-tag warning", (tag, src) => {
    const { v, diagnostics } = valueOf(`k: ${src}\n`);
    expect(v).toMatchObject({ kind: "stub", tag });
    const stubbed = diagnostics.filter((d) => d.message.includes("stubbed"));
    expect(stubbed).toHaveLength(1);
    expect(stubbed[0]!.message).toContain(tag);
    expect(stubbed[0]!.severity).toBe("warning");
    expect(stubbed[0]!.range?.start.line).toBe(1);
    expect(diagnostics.some((d) => UNKNOWN_TAG.test(d.message))).toBe(false);
    expect(diagnostics.some((d) => d.severity === "error")).toBe(false);
  });

  const dirTags = [
    "!include_dir_list",
    "!include_dir_named",
    "!include_dir_merge_list",
    "!include_dir_merge_named",
    "!include_dir_custom_x",
  ];

  it.each(dirTags)("%s yields a Stub with the real tag name and no unknown-tag warning", (tag) => {
    const { v, diagnostics } = valueOf(`k: ${tag} some/dir\n`);
    expect(v).toMatchObject({ kind: "stub", tag });
    const stubbed = diagnostics.filter((d) => d.message.includes("stubbed"));
    expect(stubbed).toHaveLength(1);
    expect(stubbed[0]!.message).toContain(tag);
    expect(diagnostics.some((d) => UNKNOWN_TAG.test(d.message))).toBe(false);
    expect(diagnostics.some((d) => d.severity === "error")).toBe(false);
  });

  it("unknown tag !foo yields a warning with a range and keeps the value as plain data", () => {
    const { v, diagnostics } = valueOf("k: !foo bar\n");
    expect(v).toBe("bar");
    const w = diagnostics.filter((d) => UNKNOWN_TAG.test(d.message));
    expect(w).toHaveLength(1);
    expect(w[0]!.severity).toBe("warning");
    expect(w[0]!.message).toContain("!foo");
    expect(w[0]!.range).toBeDefined();
    expect(w[0]!.range!.start.line).toBe(1);
    expect(diagnostics.some((d) => d.message.includes("stubbed"))).toBe(false);
  });

  it("does not touch the filesystem or environment", () => {
    const fsSpies = (["readFileSync", "readdirSync", "existsSync", "statSync", "openSync"] as const).map(
      (m) => vi.spyOn(fs, m),
    );
    const readFile = vi.spyOn(fs.promises, "readFile");
    const readdir = vi.spyOn(fs.promises, "readdir");

    const seen: string[] = [];
    const realEnv = process.env;
    const proxy = new Proxy(realEnv, {
      get(t, p, r) {
        if (typeof p === "string") seen.push(p);
        return Reflect.get(t, p, r);
      },
    });
    vi.stubEnv("HAUNTPROOF_TEST_VAR", "secret-value");
    Object.defineProperty(process, "env", { value: proxy, configurable: true, writable: true });

    let result;
    try {
      result = loadYaml(
        [
          "a: !include /definitely/does/not/exist.yaml",
          "b: !include_dir_merge_list /no/such/dir",
          "c: !env_var HAUNTPROOF_TEST_VAR",
          "d: !secret nope",
          "",
        ].join("\n"),
      );
    } finally {
      Object.defineProperty(process, "env", { value: realEnv, configurable: true, writable: true });
    }

    const v = result.value as Record<string, unknown>;
    expect(v.a).toMatchObject({ kind: "stub", tag: "!include" });
    expect(v.b).toMatchObject({ kind: "stub", tag: "!include_dir_merge_list" });
    expect(v.c).toMatchObject({ kind: "stub", tag: "!env_var" });
    expect(JSON.stringify(v.c)).not.toContain("secret-value");
    expect(result.diagnostics.some((d) => d.severity === "error")).toBe(false);
    for (const s of fsSpies) expect(s).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
    expect(readdir).not.toHaveBeenCalled();
    expect(seen).not.toContain("HAUNTPROOF_TEST_VAR");
  });
});
