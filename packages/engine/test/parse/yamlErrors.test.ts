import { describe, expect, it } from "vitest";
import { INTERNAL_ERROR_PREFIX } from "../../src/parse/diagnostics";
import { loadYaml } from "../../src/parse/yamlDocument";

function bomb(): string {
  const lines = ['a: &a ["x","x","x","x","x","x","x","x","x"]'];
  let prev = "a";
  for (const n of ["b", "c", "d", "e"]) {
    const refs = Array(9).fill(`*${prev}`).join(",");
    lines.push(`${n}: &${n} [${refs}]`);
    prev = n;
  }
  return lines.join("\n") + "\n";
}

describe("loadYaml syntax errors (Req 2.3, 5.1, 5.2)", () => {
  it("reports a single syntax error at the correct 1-based line and column", () => {
    const { diagnostics } = loadYaml("a: 1\nb: @x\nc: 3\n");
    const errors = diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].range?.start).toEqual({ line: 2, col: 4 });
  });

  it("reports a bad indent at line 3, column 1", () => {
    const { diagnostics } = loadYaml("a: 1\nb: [1, 2\nc: 3\n");
    const errors = diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].range?.start).toEqual({ line: 3, col: 1 });
  });

  it("yields one error Diagnostic per syntax error", () => {
    const loaded = loadYaml("a: @x\nb: 1\nc: @y\n");
    const errors = loaded.diagnostics.filter((d) => d.severity === "error");
    expect(loaded.doc.errors).toHaveLength(2);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.range?.start)).toEqual([
      { line: 1, col: 4 },
      { line: 3, col: 4 },
    ]);
  });
});

describe("loadYaml alias limit (Req 2.4, 5.3)", () => {
  it("returns an error Diagnostic naming alias expansion and does not throw", () => {
    let result: ReturnType<typeof loadYaml> | undefined;
    expect(() => {
      result = loadYaml(bomb());
    }).not.toThrow();
    const errors = result!.diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toMatch(/alias expansion/i);
    expect(result!.value).toBeUndefined();
  });

  it("does not use the internal-error prefix for the alias-limit Diagnostic", () => {
    const errors = loadYaml(bomb()).diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].message).not.toContain(INTERNAL_ERROR_PREFIX);
  });

  it("accepts a few aliases without error", () => {
    const { diagnostics, value } = loadYaml("a: &x 1\nb: *x\nc: *x\n");
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(value).toEqual({ a: 1, b: 1, c: 1 });
  });
});
