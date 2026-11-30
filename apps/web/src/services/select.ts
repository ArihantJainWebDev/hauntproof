import { fixStub } from "./fixStub";
import { investigationStub } from "./investigationStub";
import { parserService } from "./parser";
import { specCheckService } from "./specCheck";
import type { Services } from "./types";

export const productionServices: Services = {
  parser: parserService,
  specCheck: specCheckService,
  investigation: investigationStub,
  fix: fixStub,
};

/**
 * The one place that chooses service implementations. The production build gets
 * the honest stubs. Development and test builds load the mocks through dynamic
 * imports inside a branch guarded by the literal `import.meta.env.MODE`, which
 * Vite replaces at build time so the branch and the mock chunks are removed from
 * the production bundle (checked by test/buildOutput.test.ts).
 */
export async function selectServices(): Promise<Services> {
  if (import.meta.env.MODE !== "production") {
    const [{ createMockInvestigationService }, { fixMock }] = await Promise.all([
      import("./mock/investigationMock"),
      import("./mock/fixMock"),
    ]);
    const investigation = createMockInvestigationService();
    return {
      parser: parserService,
      specCheck: specCheckService,
      investigation,
      fix: fixMock,
      mockControls: investigation.controls,
    };
  }
  return productionServices;
}
