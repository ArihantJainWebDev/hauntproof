import { LineCounter, isScalar, parseDocument, visit } from "yaml";
import type { Document, ScalarTag, YAMLError } from "yaml";
import type { Diagnostic, SourceRange, Stub } from "../types";
import { INTERNAL_ERROR_PREFIX, err, warn } from "./diagnostics";
import { toSourceRange } from "./range";

/** Explicit alias limit, passed on every parse (Req 2.4 / 5.3). */
export const MAX_ALIAS_COUNT = 100;

const INCLUDE_DIR_PREFIX = "!include_dir_";
const FIXED_STUB_TAGS = ["!secret", "!include", "!input", "!env_var"] as const;

/**
 * Finding (yaml 2.9.1): `customTags` entries are matched by exact tag string
 * (`tag.tag === name`), so a prefix such as `!include_dir_` cannot be matched there.
 * Unresolved tags instead keep the scalar text as a string, set `node.tag` to the
 * written tag, and raise a TAG_RESOLVE_FAILED warning. We therefore register the four
 * fixed tags in `customTags` and catch every `!include_dir_*` tag in a post-parse pass
 * over the unresolved-tag path, producing the same Stub and the Req 4.2 "stubbed"
 * Diagnostic (never the Req 4.6 unknown-tag warning).
 *
 * Nothing here reads files, directories or environment variables: the tag payload is
 * only kept as text and the Stub carries just the tag name and range.
 */
function stubTag(name: string): ScalarTag {
  return {
    tag: name,
    // Placeholder; the real range-bearing Stub is installed in the post-parse pass.
    resolve: (): Stub => ({ kind: "stub", tag: name }),
    // Parsed documents only; stringification is never used.
    stringify: () => name,
  } as ScalarTag;
}

const customTags: ScalarTag[] = FIXED_STUB_TAGS.map(stubTag);

export interface LoadedYaml {
  /** Parsed document with Stub values installed in tagged scalars (never null). */
  doc: Document.Parsed;
  lineCounter: LineCounter;
  /** Plain JS value of the document (Stubs appear as `Stub` objects), or undefined if it could not be built. */
  value: unknown;
  diagnostics: Diagnostic[];
}

function stubbedDiagnostic(tag: string, range: SourceRange | undefined): Diagnostic {
  return warn(
    `${tag} value stubbed: its contents cannot be read here, so treated as a placeholder`,
    { ...(range ? { range } : {}), suggestion: "Paste the referenced contents inline to analyse them." },
  );
}

function mapYamlError(e: YAMLError): Diagnostic {
  const pos = e.linePos?.[0];
  const range: SourceRange | undefined = pos
    ? {
        start: { line: pos.line, col: pos.col },
        end: e.linePos?.[1]
          ? { line: e.linePos[1].line, col: e.linePos[1].col }
          : { line: pos.line, col: pos.col },
      }
    : undefined;
  return err(`YAML syntax error: ${e.message}`, range ? { range } : undefined);
}

/**
 * Parses YAML text. Never throws; problems are returned as Diagnostics.
 */
export function loadYaml(text: string): LoadedYaml {
  const diagnostics: Diagnostic[] = [];
  const lineCounter = new LineCounter();
  // yaml 2.9.1: `maxAliasCount` is a ToJS option, not a parse option (rejected by the
  // parseDocument typings), so the limit is passed explicitly to every `toJS` call below.
  const doc = parseDocument(text, { customTags, lineCounter });

  const fixed = new Set<string>(FIXED_STUB_TAGS);

  // The node range starts at the value; extend it back to the tag text so the range covers the tag.
  function withTagStart(r: readonly number[] | null | undefined, tag: string): readonly number[] | undefined {
    if (!r || r.length < 2) return undefined;
    const at = text.lastIndexOf(tag, r[0]);
    return at >= 0 ? [at, r[1]] : r;
  }
  try {
    visit(doc, {
      Scalar(_key, node) {
        const tag = node.tag;
        if (typeof tag !== "string" || !tag.startsWith("!") || tag.startsWith("!!")) return;
        const range = toSourceRange(withTagStart(node.range, tag), lineCounter);
        if (fixed.has(tag) || tag.startsWith(INCLUDE_DIR_PREFIX)) {
          const stub: Stub = { kind: "stub", tag };
          if (range) stub.range = range;
          node.value = stub;
          diagnostics.push(stubbedDiagnostic(tag, range));
        } else {
          diagnostics.push(
            warn(`unknown tag ${tag}: value treated as plain data`, range ? { range } : undefined),
          );
        }
      },
      Map(_key, node) {
        reportCollectionTag(node.tag, node.range);
      },
      Seq(_key, node) {
        reportCollectionTag(node.tag, node.range);
      },
    });
  } catch (e) {
    diagnostics.push(err(`${INTERNAL_ERROR_PREFIX}: YAML tag processing failed: ${e instanceof Error ? e.message : String(e)}`),
    );
  }

  function reportCollectionTag(tag: string | undefined, nodeRange: readonly number[] | null | undefined) {
    if (typeof tag !== "string" || !tag.startsWith("!") || tag.startsWith("!!")) return;
    const range = toSourceRange(withTagStart(nodeRange, tag), lineCounter);
    if (fixed.has(tag) || tag.startsWith(INCLUDE_DIR_PREFIX)) {
      diagnostics.push(stubbedDiagnostic(tag, range));
    }
    diagnostics.push(
      warn(`tag ${tag} on a collection: contents treated as plain data`, range ? { range } : undefined),
    );
  }

  for (const e of doc.errors) diagnostics.push(mapYamlError(e));

  let value: unknown;
  if (doc.errors.length === 0) {
    try {
      value = doc.toJS({ maxAliasCount: MAX_ALIAS_COUNT });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      diagnostics.push(
        err(
          /alias/i.test(msg)
            ? `YAML alias expansion limit exceeded (more than ${MAX_ALIAS_COUNT} alias expansions): ${msg}`
            : `${INTERNAL_ERROR_PREFIX}: YAML could not be converted to data: ${msg}`,
        ),
      );
    }
  }

  return { doc, lineCounter, value, diagnostics };
}
