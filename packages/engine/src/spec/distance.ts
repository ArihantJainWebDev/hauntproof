/**
 * Edit distances used for suggestions (Req 8.5, 9.3, 10.1).
 * Both functions are iterative, use O(min(|a|, |b|)) extra memory and run in
 * O(|a| · |b|) time. Inputs are bounded by the 64 KB Spec_Text cap.
 */

/** Levenshtein distance between two sequences, compared with `===`. */
function seqDistance<T>(a: readonly T[], b: readonly T[]): number {
  // Keep the shorter sequence as the row.
  const [long, short] = a.length >= b.length ? [a, b] : [b, a];
  const n = short.length;
  if (n === 0) return long.length;

  let prev: number[] = new Array<number>(n + 1);
  let curr: number[] = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= long.length; i++) {
    curr[0] = i;
    const li = long[i - 1];
    for (let j = 1; j <= n; j++) {
      const cost = li === short[j - 1] ? 0 : 1;
      const del = prev[j]! + 1;
      const ins = curr[j - 1]! + 1;
      const sub = prev[j - 1]! + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

/**
 * Levenshtein distance between two strings, over UTF-16 code units
 * (insertion, deletion and substitution each cost 1).
 */
export function levenshtein(a: string, b: string): number {
  return seqDistance(a.split(""), b.split(""));
}

/**
 * Levenshtein distance between two keyword lists, where each element is one
 * keyword. Elements are lower-cased before comparison, so `THE` equals `the`.
 */
export function keywordSeqDistance(
  a: readonly string[],
  b: readonly string[],
): number {
  return seqDistance(
    a.map((k) => k.toLowerCase()),
    b.map((k) => k.toLowerCase()),
  );
}
