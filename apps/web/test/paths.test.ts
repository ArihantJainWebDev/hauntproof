import path from "node:path";
import { describe, expect, it } from "vitest";
import { relativePosix } from "./helpers/paths";

// Regression: path checks in buildOutput, workspace and tokens tests failed on Windows,
// where relative paths use "\" (reported by a teammate running pnpm verify).
describe("relativePosix", () => {
  it("gives / separated paths for Windows paths", () => {
    expect(relativePosix("C:\\hp\\apps\\web", "C:\\hp\\apps\\web\\src\\services\\parser.ts", path.win32)).toBe("src/services/parser.ts");
    expect(relativePosix("C:\\hp\\apps\\web\\src", "C:\\hp\\apps\\web\\src\\store\\workspaceStore.ts", path.win32)).toBe("store/workspaceStore.ts");
  });

  it("leaves POSIX paths unchanged", () => {
    expect(relativePosix("/hp/apps/web", "/hp/apps/web/src/services/parser.ts", path.posix)).toBe("src/services/parser.ts");
  });
});
