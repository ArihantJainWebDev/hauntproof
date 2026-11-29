import type { LineCounter } from "yaml";
import type { SourceRange } from "../types";

/**
 * Converts a `yaml` node range ([start, valueEnd, nodeEnd] or any [start, end, ...])
 * to a 1-based SourceRange using the document's LineCounter.
 * Returns undefined when the range is missing or invalid.
 */
export function toSourceRange(
  range: readonly number[] | null | undefined,
  lineCounter: LineCounter,
): SourceRange | undefined {
  if (!range || range.length < 2) return undefined;
  const [startOffset, endOffset] = range;
  if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset)) return undefined;
  const start = lineCounter.linePos(startOffset);
  const end = lineCounter.linePos(Math.max(startOffset, endOffset));
  return {
    start: { line: start.line, col: start.col },
    end: { line: end.line, col: end.col },
  };
}
