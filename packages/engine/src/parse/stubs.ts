import type { Opaque, SourceRange, Stub } from "../types";

export function isStub(node: unknown): node is Stub {
  return (
    typeof node === "object" &&
    node !== null &&
    (node as { kind?: unknown }).kind === "stub" &&
    typeof (node as { tag?: unknown }).tag === "string"
  );
}

/** Req 4.7: Opaque node for a construct whose needed value is a Stub. */
export function stubbedOpaque(stub: Stub, range?: SourceRange): Opaque {
  const opaque: Opaque = { kind: "opaque", reason: `value stubbed (${stub.tag})` };
  const r = range ?? stub.range;
  if (r !== undefined) opaque.range = r;
  return opaque;
}
