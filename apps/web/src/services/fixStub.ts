import type { FixService } from "./types";
export const FIX_UNAVAILABLE = "Fixes are not available in this build.";
/** The unavailable fix service: used where no engine worker can run. It never starts a check. */
export const fixStub: FixService = {
  available: false,
  unavailableReason: FIX_UNAVAILABLE,
  isMock: false,
  start: () => ({ cancel() {} }),
};
