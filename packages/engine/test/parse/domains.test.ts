import { describe, expect, it } from "vitest";
import { checkEntityDomain, classifyService } from "../../src/parse/domains";

describe("checkEntityDomain", () => {
  it.each([
    "binary_sensor.door",
    "sensor.temp",
    "input_number.x",
    "person.bob",
    "group.all",
    "light.a",
    "switch.b",
    "input_boolean.c",
    "lock.front",
  ])("no warning for recognised domain %s", (id) => {
    expect(checkEntityDomain(id)).toBeUndefined();
  });

  it("warns naming the unknown domain, including climate.*", () => {
    const d = checkEntityDomain("climate.hall");
    expect(d?.severity).toBe("warning");
    expect(d?.message).toContain("climate");
  });

  it("warns for an unknown domain and carries the range", () => {
    const range = { start: { line: 1, column: 1 }, end: { line: 1, column: 5 } } as never;
    const d = checkEntityDomain("foo.bar", range);
    expect(d?.severity).toBe("warning");
    expect(d?.message).toContain("foo");
    expect(d?.range).toBe(range);
  });
});

describe("classifyService", () => {
  it.each(["light.turn_on", "switch.toggle", "input_boolean.turn_off", "lock.lock", "lock.unlock"])(
    "%s is supported",
    (s) => {
      expect(classifyService(s).kind).toBe("supported");
    },
  );

  it("lock.open is opaque, names the service, no diagnostic", () => {
    const r = classifyService("lock.open");
    expect(r.kind).toBe("opaque");
    if (r.kind === "opaque") {
      expect(r.reason).toContain("lock.open");
      expect(r.diagnostic).toBeUndefined();
    }
  });

  it("climate.set_temperature is opaque without an unknown-domain warning", () => {
    const r = classifyService("climate.set_temperature");
    expect(r.kind).toBe("opaque");
    if (r.kind === "opaque") {
      expect(r.reason).toContain("climate.set_temperature");
      expect(r.diagnostic).toBeUndefined();
    }
  });

  it("unknown service domain is opaque without diagnostic", () => {
    const r = classifyService("foo.bar");
    expect(r).toMatchObject({ kind: "opaque" });
    expect((r as { diagnostic?: unknown }).diagnostic).toBeUndefined();
  });

  it.each(["turn_on", "light.", ".turn_on", "a.b.c", "light turn_on", "", 5, null])(
    "malformed service name %j gives opaque plus error",
    (s) => {
      const r = classifyService(s);
      expect(r.kind).toBe("opaque");
      if (r.kind === "opaque") expect(r.diagnostic?.severity).toBe("error");
    },
  );
});
