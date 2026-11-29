import type { Diagnostic, SourceRange } from "../types";
import { err, warn } from "./diagnostics";

/** Domains whose services the parser maps to ServiceAction (Req 8.5). */
export const ACTION_DOMAINS: ReadonlySet<string> = new Set(["light", "switch", "input_boolean", "lock"]);

/** Domains recognised for sensing entity IDs (Req 10.3). */
export const RECOGNISED_SENSE_DOMAINS: ReadonlySet<string> = new Set([
  "binary_sensor",
  "sensor",
  "input_number",
  "person",
  "group",
]);

/**
 * Req 10.3: warning when an entity ID's domain is neither an action domain nor a
 * recognised sensing domain. Returns undefined for recognised domains.
 */
export function checkEntityDomain(entityId: string, range?: SourceRange): Diagnostic | undefined {
  const dot = entityId.indexOf(".");
  const domain = dot === -1 ? entityId : entityId.slice(0, dot);
  if (ACTION_DOMAINS.has(domain) || RECOGNISED_SENSE_DOMAINS.has(domain)) return undefined;
  return warn(
    `unknown entity domain "${domain}" in entity_id "${entityId}"`,
    range !== undefined ? { range } : undefined,
  );
}

export type ServiceClassification =
  | { kind: "supported"; domain: string; service: string }
  | { kind: "opaque"; reason: string; diagnostic?: Diagnostic };

const SERVICE_PATTERN = /^([^.\s]+)\.([^.\s]+)$/;

/**
 * Req 9.6, 9.7: classify a service name. Supported: light.*, switch.*,
 * input_boolean.*, lock.lock, lock.unlock. Other well-formed services are Opaque
 * (no unknown-domain warning). A name not of the form `domain.service` is Opaque
 * with an error Diagnostic.
 */
export function classifyService(service: unknown, range?: SourceRange): ServiceClassification {
  const extras = range !== undefined ? { range } : undefined;
  const m = typeof service === "string" ? SERVICE_PATTERN.exec(service) : null;
  if (m === null) {
    const shown = typeof service === "string" ? `"${service}"` : String(service);
    const reason = `malformed service name ${shown}`;
    return {
      kind: "opaque",
      reason,
      diagnostic: err(`${reason}: expected the form domain.service`, extras),
    };
  }
  const domain = m[1] as string;
  const name = m[2] as string;
  const supported =
    domain === "light" ||
    domain === "switch" ||
    domain === "input_boolean" ||
    (domain === "lock" && (name === "lock" || name === "unlock"));
  if (supported) return { kind: "supported", domain, service: name };
  return { kind: "opaque", reason: `unsupported service ${domain}.${name}` };
}
