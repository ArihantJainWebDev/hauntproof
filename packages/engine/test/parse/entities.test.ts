import { describe, expect, it } from "vitest";
import { resolveEntityIds } from "../../src/parse/entities";

describe("resolveEntityIds", () => {
  it("accepts a single string and a list equivalently", () => {
    expect(resolveEntityIds({ target: { entity_id: "light.a" } })).toEqual({ entityIds: ["light.a"] });
    expect(resolveEntityIds({ target: { entity_id: ["light.a", "light.b"] } })).toEqual({
      entityIds: ["light.a", "light.b"],
    });
  });

  it("unions target, top-level and data in that order", () => {
    const r = resolveEntityIds({
      data: { entity_id: "light.c" },
      entity_id: "light.b",
      target: { entity_id: "light.a" },
    });
    expect(r).toEqual({ entityIds: ["light.a", "light.b", "light.c"] });
  });

  it("de-duplicates keeping the first occurrence", () => {
    const r = resolveEntityIds({
      target: { entity_id: ["light.a", "light.b", "light.a"] },
      entity_id: ["light.b", "light.c"],
      data: { entity_id: "light.a" },
    });
    expect(r).toEqual({ entityIds: ["light.a", "light.b", "light.c"] });
  });

  it.each([
    ["target", "area_id", { target: { area_id: "kitchen" } }],
    ["top level", "area_id", { area_id: "kitchen" }],
    ["data", "area_id", { data: { area_id: "kitchen" } }],
    ["target", "device_id", { target: { device_id: "abc" } }],
    ["top level", "device_id", { device_id: "abc" }],
    ["data", "device_id", { data: { device_id: "abc" } }],
  ])("area/device in %s (%s) is opaque", (_loc, key, node) => {
    const r = resolveEntityIds(node);
    expect(r).toHaveProperty("opaqueReason");
    expect((r as { opaqueReason: string }).opaqueReason).toContain(key);
  });

  it("stays opaque when entity_id is present alongside area_id", () => {
    const r = resolveEntityIds({ target: { entity_id: "light.a", area_id: "kitchen" } });
    expect(r).toHaveProperty("opaqueReason");
    expect(r).not.toHaveProperty("entityIds");
  });

  it("reports no entity target when none is given", () => {
    expect(resolveEntityIds({ service: "light.turn_on" })).toEqual({ opaqueReason: "no entity target" });
    expect(resolveEntityIds({ target: {}, data: {} })).toEqual({ opaqueReason: "no entity target" });
  });

  // HA comp_entity_ids: Lower, then match "all"/"none". No strip.
  it.each(["all", "ALL", "All"])("entity_id %s is Opaque 'entity_id: all, not expanded'", (v) => {
    expect(resolveEntityIds({ service: "light.turn_off", entity_id: v })).toEqual({
      opaqueReason: "entity_id: all, not expanded",
    });
    expect(resolveEntityIds({ service: "light.turn_off", target: { entity_id: v } })).toEqual({
      opaqueReason: "entity_id: all, not expanded",
    });
    expect(resolveEntityIds({ service: "light.turn_off", data: { entity_id: v } })).toEqual({
      opaqueReason: "entity_id: all, not expanded",
    });
  });

  it("entity_id all wins over other listed entities", () => {
    expect(resolveEntityIds({ target: { entity_id: "light.a" }, data: { entity_id: "all" } })).toEqual({
      opaqueReason: "entity_id: all, not expanded",
    });
  });

  it.each(["none", "NONE"])("entity_id %s is Opaque 'no entity target'", (v) => {
    expect(resolveEntityIds({ entity_id: v })).toEqual({ opaqueReason: "no entity target" });
  });

  it("entity_id none contributes no entities but other sources still count", () => {
    expect(resolveEntityIds({ target: { entity_id: "none" }, data: { entity_id: "light.a" } })).toEqual({
      entityIds: ["light.a"],
    });
  });

  it("does not strip: ' all' and a list ['all'] are not the keyword", () => {
    expect(resolveEntityIds({ entity_id: " all" })).toEqual({ entityIds: ["all"] });
    expect(resolveEntityIds({ entity_id: ["all"] })).toEqual({ entityIds: ["all"] });
  });

  // HA cv.entity_ids / comp_entity_ids: a string is split on commas and each part stripped.
  it("splits a comma-separated string and trims each part", () => {
    expect(resolveEntityIds({ target: { entity_id: "light.a, light.b ,light.c" } })).toEqual({
      entityIds: ["light.a", "light.b", "light.c"],
    });
    expect(resolveEntityIds({ entity_id: "light.a,light.a" })).toEqual({ entityIds: ["light.a"] });
  });

  it("does not split list elements and leaves a string with an empty segment unsplit", () => {
    expect(resolveEntityIds({ entity_id: ["light.a,light.b"] })).toEqual({ entityIds: ["light.a,light.b"] });
    expect(resolveEntityIds({ entity_id: "light.a,,light.b" })).toEqual({ entityIds: ["light.a,,light.b"] });
  });

  it.each([
    ["target", { target: { entity_id: ["light.a", 5] } }],
    ["top level", { entity_id: ["light.a", null] }],
    ["data", { data: { entity_id: [{ x: 1 }, "light.a"] } }],
    ["scalar number", { entity_id: 42 }],
  ])("a non-string entity_id element (%s) makes the action opaque", (_loc, node) => {
    expect(resolveEntityIds(node)).toEqual({ opaqueReason: "invalid entity_id: non-string element" });
  });
});
