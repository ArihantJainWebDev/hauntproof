import { z } from "zod";
import { describe, expect, it } from "vitest";
import { parseAutomations } from "../../src/parse";

/**
 * Regression (found by the Firefox run of the deployed suite, 1 Dec): zod's JIT probes for eval with
 * `new Function("")`. The app's CSP has no 'unsafe-eval', so Firefox logged a CSP error on every load.
 * The parser module switches zod to jitless parsing before it builds any schema.
 */
describe("bugfix: zod never probes for eval", () => {
  // First in the file: zod caches its eval probe, so a later parse would not show it.
  it("parsing does not call the Function constructor", () => {
    const original = globalThis.Function;
    let calls = 0;
    globalThis.Function = new Proxy(original, {
      apply(target, self, args) {
        calls += 1;
        return Reflect.apply(target, self, args);
      },
      construct(target, args) {
        calls += 1;
        return Reflect.construct(target, args);
      },
    });
    try {
      parseAutomations("- id: b\n  triggers:\n    - trigger: state\n      entity_id: light.x\n      to: 'on'\n  actions:\n    - action: light.turn_off\n      target:\n        entity_id: light.x\n");
    } finally {
      globalThis.Function = original;
    }
    expect(calls).toBe(0);
  });
  it("loading the parser sets zod to jitless", () => {
    expect(parseAutomations("- id: a\n  triggers: []\n  actions: []\n").automations).toHaveLength(1);
    expect(z.config().jitless).toBe(true);
  });

});
