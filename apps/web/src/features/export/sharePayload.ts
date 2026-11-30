import { FILE_SIZE_CAP } from "../../import/fileGate";

/**
 * Share links carry the workspace (automations, house spec, sample name) in the
 * URL fragment only. Fragments are not sent to servers, and the app makes no
 * request with them. The recipient re-runs the séance locally.
 */
export interface SharedWorkspace {
  v: 1;
  yaml: string;
  spec: string;
  sample: string | null;
}

/** Maximum length of the encoded payload in characters (documented in docs/UI_HANDOFF.md). */
export const SHARE_MAX_CHARS = 8192;

export type EncodeResult = { ok: true; encoded: string } | { ok: false; reason: "too_large"; size: number };
export type DecodeResult = { ok: true; workspace: SharedWorkspace; bytes: number } | { ok: false; reason: "too_large" | "invalid" };

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isSharedWorkspace(value: unknown): value is SharedWorkspace {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).sort().join(",") === "sample,spec,v,yaml"
    && v.v === 1
    && typeof v.yaml === "string" && v.yaml.length <= FILE_SIZE_CAP
    && typeof v.spec === "string" && v.spec.length <= FILE_SIZE_CAP
    && (v.sample === null || (typeof v.sample === "string" && /^[a-z0-9-]{1,64}$/.test(v.sample)));
}

export function encodeShare(workspace: Omit<SharedWorkspace, "v">): EncodeResult {
  const payload: SharedWorkspace = { v: 1, yaml: workspace.yaml, spec: workspace.spec, sample: workspace.sample };
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  return encoded.length > SHARE_MAX_CHARS ? { ok: false, reason: "too_large", size: encoded.length } : { ok: true, encoded };
}

/**
 * Decodes untrusted fragment text. The size and alphabet are checked first, and
 * a base64 length of 1 mod 4 (the only shape atob rejects for this alphabet) is
 * refused, so atob cannot throw. A fatal TextDecoder and JSON.parse each throw
 * one known error type for bad input; those are caught at the call and anything
 * else is rethrown.
 */
export function decodeShare(encoded: string): DecodeResult {
  if (encoded.length > SHARE_MAX_CHARS) return { ok: false, reason: "too_large" };
  if (!/^[A-Za-z0-9_-]*$/.test(encoded) || encoded.length % 4 === 1) return { ok: false, reason: "invalid" };
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // Checked by name: the decoder may come from another realm (jsdom) than this module's TypeError.
    if (error instanceof Error && error.name === "TypeError") return { ok: false, reason: "invalid" };
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, reason: "invalid" };
    throw error;
  }
  return isSharedWorkspace(value) ? { ok: true, workspace: value, bytes: bytes.length } : { ok: false, reason: "invalid" };
}

export function shareUrl(location: Pick<Location, "origin" | "pathname">, encoded: string): string {
  return `${location.origin}${location.pathname}#/investigate?share=${encoded}`;
}
