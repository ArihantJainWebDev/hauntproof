import type { InvestigationService } from "./types";

export const INVESTIGATION_UNAVAILABLE = "The investigation engine is not connected in this build yet.";

/** Production stub until the engine worker (M8b) exists. It never emits an event. */
export const investigationStub: InvestigationService = {
  available: false,
  unavailableReason: INVESTIGATION_UNAVAILABLE,
  isMock: false,
  engineVersion: "unavailable",
  start() {
    return { cancel() {} };
  },
};
