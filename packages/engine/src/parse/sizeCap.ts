import type { Diagnostic } from "../types";
import { err } from "./diagnostics";

/** Maximum accepted Input_Text size: 2 MiB of UTF-8 (Req 2.1, 2.2). */
export const SIZE_CAP_BYTES = 2_097_152;

/**
 * Size cap check on the UTF-8 byte length of the text (Req 2.5, 12.1, 12.2).
 * Must run before any YAML call. Text equal to the cap is accepted.
 */
export function checkSizeCap(text: string): Diagnostic | undefined {
  const size = new TextEncoder().encode(text).length;
  if (size <= SIZE_CAP_BYTES) return undefined;
  return err(
    `input is too large: ${size} bytes exceeds the size cap of ${SIZE_CAP_BYTES} bytes`,
    { suggestion: `Reduce the input to at most ${SIZE_CAP_BYTES} bytes.` },
  );
}
