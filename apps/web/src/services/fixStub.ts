import type { FixResult } from "@hauntproof/engine";
import type { FixService } from "./types";

export const FIX_UNAVAILABLE = "Fixes are not available in this build yet.";

/** Production stub until fix templates and re-verification (M7) exist. */
export const fixStub: FixService = {
  available: false,
  unavailableReason: FIX_UNAVAILABLE,
  isMock: false,
  propose(): Promise<FixResult[]> {
    return Promise.resolve([]);
  },
};
