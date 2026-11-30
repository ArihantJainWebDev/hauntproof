import type { Diagnostic, HouseSpec, Monitor } from "../types";
import type { ParsedAtom } from "./atoms";
import { err } from "./diagnostics";
import { validateEntity, type KnownEntities } from "./entities";
import { splitLines, toSentence, type SentenceLine } from "./lines";
import { completeMonitor, entityTokensOf, parseSentence, type ParsedSentence } from "./parseSentence";
import { pos, range } from "./range";
import { requireNumericDomain, validateState } from "./states";
import { tokenize } from "./tokenize";

/**
 * House-spec entry point (Req 1, 9, 10).
 *
 * Pure and deterministic: no network, file or environment access (Req 1.2,
 * 1.4). Total: every failure is a Diagnostic, never an exception (Req 1.3).
 */

/** Maximum UTF-8 size of Spec_Text in bytes (Req 1.9). */
export const MAX_SPEC_BYTES = 65_536;

/** Domain checks for one condition Atom (Req 10.1–10.3). */
function validateAtom(a: ParsedAtom): Diagnostic | null {
  if (a.atom.kind === "is") return validateState(a.atom.entityId, a.valueTok);
  return requireNumericDomain(a.atom.entityId, a.opTok);
}

/**
 * Every entity, state and numeric-atom Diagnostic of a parsed Sentence:
 * one per unknown entity Token in written order (Req 9.2, 9.4), then the
 * state and numeric-domain checks in written order (Req 10).
 */
function validateParsed(p: ParsedSentence, known: KnownEntities): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const tok of entityTokensOf(p)) {
    const d = validateEntity(tok, known);
    if (d !== undefined) out.push(d);
  }
  const push = (d: Diagnostic | null): void => {
    if (d !== null) out.push(d);
  };
  switch (p.kind) {
    case "Stability":
      break;
    case "Invariant":
      for (const a of p.guard.atoms) push(validateAtom(a));
      push(validateState(p.forbidden.entityId, p.forbidden.stateTok));
      break;
    case "Response":
      for (const a of p.trigger.atoms) push(validateAtom(a));
      push(validateState(p.required.entityId, p.required.stateTok));
      break;
  }
  return out;
}

/** Diagnostics and, when clean, the Monitor of one non-blank Sentence (Req 1.7, 1.8). */
function parseOne(
  s: SentenceLine,
  known: KnownEntities,
): { monitor?: Monitor; diagnostics: Diagnostic[] } {
  const tokenized = tokenize(s.text, s.lineNo, s.col);
  // Bad characters are already reported; skip the grammar to avoid duplicates.
  if (tokenized.diagnostics.length > 0) return { diagnostics: tokenized.diagnostics };

  const parsed = parseSentence(tokenized.tokens);
  if (!parsed.ok) return { diagnostics: [parsed.diagnostic] };

  const diagnostics = validateParsed(parsed.value, known);
  if (diagnostics.some((d) => d.severity === "error")) return { diagnostics };

  const sentenceRange = range(pos(s.lineNo, s.col), pos(s.lineNo, s.col + s.text.length));
  return {
    monitor: completeMonitor(parsed.value.monitor, s.text, sentenceRange),
    diagnostics,
  };
}

/**
 * Parse Spec_Text into a `HouseSpec` (Req 1.1). Each non-blank Line is one
 * Sentence (Req 1.5); a Sentence with any error Diagnostic adds no Monitor
 * and parsing continues with the next Line (Req 1.8).
 */
export function parseHouseSpec(text: string, known: KnownEntities): HouseSpec {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_SPEC_BYTES) {
    return {
      monitors: [],
      diagnostics: [
        err(
          `The house spec is too large: ${bytes} bytes, but the limit is 64 KB (${MAX_SPEC_BYTES} bytes).`,
        ),
      ],
    };
  }

  const monitors: Monitor[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const line of splitLines(text)) {
    const s = toSentence(line);
    if (s.blank) continue;
    const r = parseOne(s, known);
    diagnostics.push(...r.diagnostics);
    if (r.monitor !== undefined) monitors.push(r.monitor);
  }
  return { monitors, diagnostics };
}
