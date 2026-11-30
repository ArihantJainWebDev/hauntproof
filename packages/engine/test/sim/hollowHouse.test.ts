import { describe, it } from "vitest";

// PENDING: the Hollow House fixture is authored in milestone P0-11.
// This smoke test must be enabled (change `it.skip` to `it`) and given a real
// fixture load at that point. Do not fabricate the fixture here.
//
// Once the fixture exists, the test will:
// 1. Parse the Hollow House YAML with `parseAutomations` (from `@hauntproof/engine`).
// 2. Run `simulate` on the resulting IR with a short command list
//    (for example Motion on, Advance, SetAmbient, Advance to next timer).
// 3. Expect `last` not to be a SimError, and the trace's `time` values to be
//    non-decreasing (PB-4).
describe("Hollow House simulator smoke test (pending until milestone P0-11)", () => {
  // Requirement 15.4: `simulate` applies the commands in order with no SimError,
  // and virtual time in the trace is non-decreasing.
  it.skip("simulates a short command list with no SimError and a non-decreasing trace", () => {});
});
