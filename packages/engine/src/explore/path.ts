/**
 * Replay path format (X-05; design "Replay path format").
 *
 *   fcx1|<counterexamplePath>|<replayPath>|<key>
 *
 * Each part is encoded with encodeURIComponent. fast-check 4.11.0 needs both its
 * counterexample path and the commands' replay path to replay a shrunk fc.commands
 * case (design, "X-05 experiment"); the key is the violation key the Run was shrunk
 * toward, so replay checks for the same ghost.
 *
 * decodeURIComponent throws on a malformed escape, so each part is checked against a
 * well-formed-escape pattern before decoding; nothing here catches.
 */

const PREFIX = "fcx1";
const COUNTEREXAMPLE_PATH = /^\d+(:\d+)*$/;
const WELL_FORMED = /^(?:[^%]|%[0-9A-Fa-f]{2})*$/;
const REPLAY_PATH_IN_TEXT = /\/\*replayPath="([^"]*)"\*\//;

export function formatPath(counterexamplePath: string, replayPath: string, key: string): string {
  return [PREFIX, counterexamplePath, replayPath, key].map((part, i) => (i === 0 ? part : encodeURIComponent(part))).join("|");
}

export type ParsedPath =
  | { ok: true; counterexamplePath: string; replayPath: string; key: string }
  | { ok: false; reason: string };

export function parsePath(path: string): ParsedPath {
  const parts = path.split("|");
  if (parts[0] !== PREFIX) return { ok: false, reason: `path must start with "${PREFIX}|"` };
  if (parts.length !== 4) return { ok: false, reason: `path must have 4 parts separated by "|", found ${parts.length}` };
  const decoded: string[] = [];
  for (const part of parts.slice(1)) {
    // A well-formed escape sequence can still decode to an invalid UTF-8 sequence
    // (for example "%C3"), so the decoded bytes are also checked below.
    if (!WELL_FORMED.test(part) || !validUtf8Escapes(part)) {
      return { ok: false, reason: "path has a malformed percent escape" };
    }
    decoded.push(decodeURIComponent(part));
  }
  const [counterexamplePath, replayPath, key] = decoded as [string, string, string];
  if (!COUNTEREXAMPLE_PATH.test(counterexamplePath)) {
    return { ok: false, reason: "counterexample path must be numbers separated by \":\"" };
  }
  if (key.length === 0) return { ok: false, reason: "path has an empty violation key" };
  return { ok: true, counterexamplePath, replayPath, key };
}

/** Reads the commands' replay path from fast-check's string form of a commands value. */
export function readReplayPath(text: string): string | undefined {
  return REPLAY_PATH_IN_TEXT.exec(text)?.[1];
}

/**
 * True when every run of %XX escapes in `part` forms valid UTF-8, so decodeURIComponent
 * cannot throw. ASCII characters outside escapes are always fine.
 */
function validUtf8Escapes(part: string): boolean {
  const bytes: number[] = [];
  const flush = (): boolean => {
    const ok = isValidUtf8(bytes);
    bytes.length = 0;
    return ok;
  };
  for (let i = 0; i < part.length; ) {
    if (part[i] === "%") {
      bytes.push(parseInt(part.slice(i + 1, i + 3), 16));
      i += 3;
    } else {
      if (!flush()) return false;
      i += 1;
    }
  }
  return flush();
}

function isValidUtf8(bytes: readonly number[]): boolean {
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i]!;
    let need: number;
    let min: number;
    if (b < 0x80) {
      i += 1;
      continue;
    } else if (b >= 0xc2 && b <= 0xdf) {
      need = 1;
      min = 0x80;
    } else if (b >= 0xe0 && b <= 0xef) {
      need = 2;
      min = 0x800;
    } else if (b >= 0xf0 && b <= 0xf4) {
      need = 3;
      min = 0x10000;
    } else {
      return false;
    }
    let cp = b & (need === 1 ? 0x1f : need === 2 ? 0x0f : 0x07);
    for (let j = 1; j <= need; j += 1) {
      const c = bytes[i + j];
      if (c === undefined || (c & 0xc0) !== 0x80) return false;
      cp = (cp << 6) | (c & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return false;
    i += need + 1;
  }
  return true;
}
