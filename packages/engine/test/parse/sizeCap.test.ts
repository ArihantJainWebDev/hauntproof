import { describe, expect, it } from "vitest";
import { SIZE_CAP_BYTES, checkSizeCap } from "../../src/parse/sizeCap";

describe("checkSizeCap", () => {
  it("uses a 2 MiB cap", () => {
    expect(SIZE_CAP_BYTES).toBe(2_097_152);
  });

  it("accepts text exactly at the cap", () => {
    expect(checkSizeCap("a".repeat(SIZE_CAP_BYTES))).toBeUndefined();
  });

  it("accepts empty text", () => {
    expect(checkSizeCap("")).toBeUndefined();
  });

  it("rejects text one byte over the cap with an error", () => {
    const d = checkSizeCap("a".repeat(SIZE_CAP_BYTES + 1));
    expect(d).toBeDefined();
    expect(d!.severity).toBe("error");
  });

  it("counts multi-byte UTF-8 characters as bytes, not code units", () => {
    // "é" is 1 code unit but 2 bytes: half the cap in code units hits the cap exactly.
    const atCap = "é".repeat(SIZE_CAP_BYTES / 2);
    expect(atCap.length).toBe(SIZE_CAP_BYTES / 2);
    expect(checkSizeCap(atCap)).toBeUndefined();

    const over = atCap + "a";
    expect(over.length).toBeLessThan(SIZE_CAP_BYTES);
    expect(checkSizeCap(over)).toBeDefined();

    // 4-byte emoji (2 code units): 524_288 * 4 = cap; one more byte is over.
    const emojiAtCap = "😀".repeat(SIZE_CAP_BYTES / 4);
    expect(checkSizeCap(emojiAtCap)).toBeUndefined();
    expect(checkSizeCap(emojiAtCap + "a")).toBeDefined();
  });

  it("message contains both the cap and the actual size", () => {
    const size = SIZE_CAP_BYTES + 1;
    const d = checkSizeCap("a".repeat(size));
    expect(d!.message).toContain(String(SIZE_CAP_BYTES));
    expect(d!.message).toContain(String(size));
  });

  it("reports the byte size, not the code-unit length, in the message", () => {
    const text = "é".repeat(SIZE_CAP_BYTES / 2) + "a";
    const d = checkSizeCap(text);
    expect(d!.message).toContain(String(SIZE_CAP_BYTES + 1));
  });
});
