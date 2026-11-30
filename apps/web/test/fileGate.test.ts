import { describe, expect, it } from "vitest";
import { FILE_SIZE_CAP, shouldReadFile } from "../src/import/fileGate";

describe("shouldReadFile", () => {
  it("accepts supported extensions at the exact size cap", () => {
    expect(shouldReadFile("automations.YAML", FILE_SIZE_CAP)).toEqual({ ok: true });
    expect(shouldReadFile("notes.txt", 0)).toEqual({ ok: true });
  });

  it("rejects unsupported extensions before reading", () => {
    expect(shouldReadFile("automations.json", 12)).toEqual({ ok: false, reason: "extension" });
  });

  it("rejects files over the byte cap", () => {
    expect(shouldReadFile("automations.yaml", FILE_SIZE_CAP + 1)).toEqual({ ok: false, reason: "size" });
  });
});
