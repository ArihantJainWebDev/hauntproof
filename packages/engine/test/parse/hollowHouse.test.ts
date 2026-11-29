import { describe, it } from "vitest";

// PENDING: the Hollow House fixture is authored in milestone P0-11.
// These acceptance checks must be enabled (change `it.skip` to `it`) and given
// a real fixture load at that point. Do not fabricate the fixture here.
describe("Hollow House acceptance (pending until milestone P0-11)", () => {
  // Requirement 3.1 (MWP-1a): 12 to 25 Automation nodes.
  it.skip("parses to between 12 and 25 automations", () => {});

  // Requirement 3.2: zero error-severity Diagnostics.
  it.skip("parses with zero error-severity diagnostics", () => {});
});
