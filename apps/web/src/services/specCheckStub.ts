import type { Diagnostic } from "@hauntproof/engine";
import type { SpecCheckService } from "./types";

export const SPEC_CHECK_UNAVAILABLE = "House-spec checking is not available in this build yet.";

/** Unavailable adapter for builds without the EARS engine. Production uses `specCheck.ts`. */
export const specCheckStub: SpecCheckService = {
  isMock: false,
  check(): Promise<Diagnostic[]> {
    return Promise.resolve([{ severity: "info", message: SPEC_CHECK_UNAVAILABLE }]);
  },
};
