import { isSeq } from "yaml";
import type { Coverage, CoverageItem, Diagnostic, IR } from "../types";
import { assembleAutomation, assembleStubAutomation, finalizeAutomationIds } from "./automation";
import type { AssembledAutomation } from "./automation";
import { createCtx } from "./context";
import { computeCoverage } from "./coverage";
import { INTERNAL_ERROR_PREFIX, err } from "./diagnostics";
import { normaliseAutomation } from "./normalise";
import { toSourceRange } from "./range";
import { validateAutomation } from "./schema";
import type { Path } from "./schema";
import { detectShape } from "./shape";
import { checkSizeCap } from "./sizeCap";
import { isStub } from "./stubs";
import { loadYaml } from "./yamlDocument";

const EMPTY_COVERAGE: Coverage = { supported: 0, total: 0, unsupported: [] };

/**
 * Parses Home Assistant automation YAML into the IR. Never throws (Req 6.1): every problem
 * is a Diagnostic. This is the only catch for unexpected errors in the parser (Req 6.2).
 * All state is local to the call (Req 6.4).
 */
export function parseAutomations(text: string): IR {
  const ctx = createCtx();
  const diagnostics: Diagnostic[] = [];
  try {
    const tooLarge = checkSizeCap(text);
    if (tooLarge) {
      return { automations: [], coverage: { ...EMPTY_COVERAGE, unsupported: [] }, diagnostics: [tooLarge] };
    }

    const loaded = loadYaml(text);
    diagnostics.push(...loaded.diagnostics);
    const env = { doc: loaded.doc, lineCounter: loaded.lineCounter };

    const assembled: AssembledAutomation[] = [];

    // value is undefined when YAML errors prevented building the data: nothing to detect.
    if (loaded.value !== undefined) {
      const shape = detectShape(loaded.value, toSourceRange(loaded.doc.contents?.range, loaded.lineCounter));
      diagnostics.push(...shape.diagnostics);

      const seqNode = shape.shape === "automation-key" ? loaded.doc.get("automation", true) : loaded.doc.contents;
      const nodes: unknown[] = isSeq(seqNode) ? seqNode.items : [loaded.doc.contents];
      const prefix: Path = shape.shape === "automation-key" ? ["automation"] : [];
      const indexed = shape.shape === "list" || shape.shape === "automation-key";

      shape.items.forEach((item, i) => {
        const position = i + 1;
        const basePath: Path = indexed ? [...prefix, i] : [];
        if (isStub(item)) {
          assembled.push(assembleStubAutomation(item, position, ctx));
          return;
        }
        // Validate against the normalised keys: a legacy `trigger` is checked like `triggers`.
        let candidate: unknown = item;
        if (typeof item === "object" && item !== null && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          candidate = {
            ...rec,
            ...("triggers" in rec || "trigger" in rec ? { triggers: "triggers" in rec ? rec["triggers"] : rec["trigger"] } : {}),
            ...("conditions" in rec || "condition" in rec
              ? { conditions: "conditions" in rec ? rec["conditions"] : rec["condition"] }
              : {}),
            ...("actions" in rec || "action" in rec ? { actions: "actions" in rec ? rec["actions"] : rec["action"] } : {}),
          };
        }
        const valid = validateAutomation(candidate, ctx.diagnostics, basePath, env);
        if (valid === undefined) return;
        const raw = normaliseAutomation(nodes[i], { lineCounter: loaded.lineCounter, diagnostics: ctx.diagnostics });
        if (raw === undefined) {
          ctx.diagnostics.push(
            err(`invalid automation at ${basePath.join(".")}: expected a mapping`, { path: basePath }),
          );
          return;
        }
        assembled.push(assembleAutomation(raw, position, basePath, ctx, env));
      });
    }

    diagnostics.push(...finalizeAutomationIds(assembled, ctx));

    // Only items recorded while assembling an automation that is in the IR count.
    const items: CoverageItem[] = assembled.flatMap((a) => ctx.unsupported.slice(a.unsupportedStart, a.unsupportedEnd));
    const automations = assembled.map((a) => a.automation);
    const coverage = computeCoverage(automations, items, ctx);

    return { automations, coverage, diagnostics: [...diagnostics, ...ctx.diagnostics] };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      automations: [],
      coverage: { ...EMPTY_COVERAGE, unsupported: [] },
      diagnostics: [...diagnostics, ...ctx.diagnostics, err(`${INTERNAL_ERROR_PREFIX}: ${message}`)],
    };
  }
}
