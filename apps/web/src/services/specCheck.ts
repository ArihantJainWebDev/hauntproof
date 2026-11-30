import { collectKnownEntities, parseHouseSpec } from "@hauntproof/engine";
import type { SpecCheckService } from "./types";

/**
 * Production house-spec check: the EARS engine's tokenizer, parser and
 * validation, against the entity IDs in the parsed automations and layout.
 * `parseHouseSpec` returns diagnostics and never throws for user text.
 */
export const specCheckService: SpecCheckService = {
  isMock: false,
  check(text, { ir, layout }) {
    if (text.trim() === "") return Promise.resolve([]);
    return Promise.resolve(parseHouseSpec(text, collectKnownEntities(ir, layout ?? undefined)).diagnostics);
  },
};
