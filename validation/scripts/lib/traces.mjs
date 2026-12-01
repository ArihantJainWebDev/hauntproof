// scripts/lib/traces.mjs
// HA_Side: retrieves the HA_Trace of every run of every automation HA reported
// (Scenario automations and `sensor_reporter`) after the Observation_Window has ended and
// the Safety_Stop has been applied (Requirement 10.1), and warns when fewer HA_Traces come
// back than the Raw_Capture shows `automation_triggered` runs (Requirement 10.2).
//
// The WebSocket is injected as a minimal, already-authenticated wrapper (`TraceSocket`):
//   send(msg) -> Promise<result>
// `msg` has no `id`; the wrapper assigns the message id, sends it, and resolves with the
// `result` field of the matching `{ type: "result", success: true }` reply. It rejects (or
// throws) on `success: false`, a close or a timeout. Nothing here opens a socket, reads the
// HA_Token or touches the disk; the caller writes each returned entry with
// `writeRunFile(runDir, entry.file, entry.trace)`.
//
// Expected failures are values: a failed `trace/list` or `trace/get` adds a warning and the
// retrieval continues with the next run or automation. Every warning goes through `redact`.

import { redact } from "../../src/secrets.mjs";

/** Run_Record directory that holds the HA_Traces (`ha.json` `files.haTraces`). */
export const HA_TRACES_DIR = "ha-traces";

/** A path segment usable as a directory or file name under `ha-traces/`. */
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/**
 * @typedef {{ send: (msg: Record<string, unknown>) => Promise<unknown> }} TraceSocket
 */

/**
 * One retrieved HA_Trace. `automation` is the HA item id (the directory name under
 * `ha-traces/`), `file` the path relative to the run directory, as `RunDetail.haTraces` reads it.
 * @typedef {{ automation: string, runId: string, file: string, trace: unknown }} FetchedTrace
 */

/**
 * @typedef {{
 *   triggeredCounts?: Record<string, number>,
 *   token?: string,
 * }} FetchTracesOptions
 */

/**
 * @typedef {{
 *   traces: FetchedTrace[],
 *   byAutomation: Record<string, unknown[]>,
 *   counts: Record<string, { traces: number, triggered: number | null }>,
 *   warnings: string[],
 * }} FetchTracesResult
 */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Code-unit order, independent of locale. @param {string} a @param {string} b */
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {unknown} e */
function errorText(e) {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  if (isRecord(e) && isRecord(e.error) && typeof e.error.message === "string") return e.error.message;
  return "unknown error";
}

/**
 * Start time of a `trace/list` summary, for ordering runs oldest first.
 * @param {Record<string, unknown>} summary
 */
function startOf(summary) {
  const ts = summary.timestamp;
  return isRecord(ts) && typeof ts.start === "string" ? ts.start : "";
}

/**
 * Retrieve every HA_Trace of every automation item id (Requirement 10.1): one `trace/list`
 * per automation, then one `trace/get` per listed run. When `opts.triggeredCounts` gives an
 * automation's `automation_triggered` count in the Raw_Capture window and fewer traces were
 * retrieved, a warning names the automation and both counts (Requirement 10.2). An automation
 * that appears only in `triggeredCounts` is checked too (it has 0 traces).
 * @param {TraceSocket} ws
 * @param {readonly string[]} automationIds  item ids (`attributes.id` of `automation.*`)
 * @param {FetchTracesOptions} [opts]
 * @returns {Promise<FetchTracesResult>}
 */
export async function fetchTraces(ws, automationIds, opts = {}) {
  const token = opts.token;
  /** @type {string[]} */
  const warnings = [];
  /** @param {string} text */
  const warn = (text) => warnings.push(redact(text, token));

  /** @type {FetchedTrace[]} */
  const traces = [];
  /** @type {Record<string, unknown[]>} */
  const byAutomation = {};
  /** @type {Record<string, { traces: number, triggered: number | null }>} */
  const counts = {};

  const ids = [...new Set(automationIds)];
  for (const id of ids) {
    byAutomation[id] = [];
    if (typeof id !== "string" || !SAFE_SEGMENT_RE.test(id)) {
      warn(`traces: skipped automation with unusable item id ${JSON.stringify(String(id))}`);
      continue;
    }

    /** @type {unknown} */
    let listed;
    try {
      listed = await ws.send({ type: "trace/list", domain: "automation", item_id: id });
    } catch (e) {
      warn(`traces: trace/list failed for automation "${id}": ${errorText(e)}`);
      continue;
    }
    if (!Array.isArray(listed)) {
      warn(`traces: trace/list for automation "${id}" returned no list`);
      continue;
    }

    const runs = listed
      .filter(isRecord)
      .filter((s) => s.item_id === undefined || s.item_id === id)
      .sort((a, b) => byCodeUnit(startOf(a), startOf(b)) || byCodeUnit(String(a.run_id), String(b.run_id)));

    for (const summary of runs) {
      const runId = summary.run_id;
      if (typeof runId !== "string" || !SAFE_SEGMENT_RE.test(runId)) {
        warn(`traces: skipped a run of automation "${id}" with unusable run_id`);
        continue;
      }
      /** @type {unknown} */
      let trace;
      try {
        trace = await ws.send({ type: "trace/get", domain: "automation", item_id: id, run_id: runId });
      } catch (e) {
        warn(`traces: trace/get failed for automation "${id}" run ${runId}: ${errorText(e)}`);
        continue;
      }
      traces.push({ automation: id, runId, file: `${HA_TRACES_DIR}/${id}/${runId}.json`, trace });
      byAutomation[id].push(trace);
    }
  }

  const triggered = opts.triggeredCounts ?? {};
  const all = [...new Set([...ids, ...Object.keys(triggered)])].sort(byCodeUnit);
  for (const id of all) {
    const got = byAutomation[id]?.length ?? 0;
    const want = triggered[id];
    const known = typeof want === "number" && Number.isFinite(want);
    counts[id] = { traces: got, triggered: known ? want : null };
    if (known && got < want) {
      warn(
        `traces: automation "${id}" has ${got} HA_Traces but ${want} automation_triggered runs in the Raw_Capture window`,
      );
    }
  }

  return { traces, byAutomation, counts, warnings };
}

/**
 * Count `automation_triggered` runs per automation item id from Raw_Capture entries. The
 * Raw_Capture holds `state_changed` events only; HA updates an automation entity's
 * `attributes.last_triggered` each time it triggers, so each `state_changed` of an
 * `automation.*` entity whose `last_triggered` is set and differs from the old state's counts
 * as one run. `entityToItemId` maps `automation.<x>` to its item id (`attributes.id`); an
 * event's own `new_state.attributes.id` is used when the map has no entry.
 * When `windowStartIso`/`windowEndIso` are given, only events with `haEventIso` inside
 * `[start, end]` count.
 * @param {readonly { event: unknown, haEventIso: string }[]} entries
 * @param {Record<string, string>} [entityToItemId]
 * @param {{ windowStartIso?: string | null, windowEndIso?: string | null }} [window]
 * @returns {Record<string, number>}
 */
export function countTriggered(entries, entityToItemId = {}, window = {}) {
  const startMs = window.windowStartIso ? Date.parse(window.windowStartIso) : Number.NEGATIVE_INFINITY;
  const endMs = window.windowEndIso ? Date.parse(window.windowEndIso) : Number.POSITIVE_INFINITY;
  /** @type {Record<string, number>} */
  const out = {};
  for (const entry of entries) {
    const at = Date.parse(entry.haEventIso);
    if (Number.isFinite(at) && (at < startMs || at > endMs)) continue;
    const msg = entry.event;
    const ev = isRecord(msg) && isRecord(msg.event) ? msg.event : msg;
    if (!isRecord(ev) || !isRecord(ev.data)) continue;
    const { entity_id: entityId, new_state: ns, old_state: os } = ev.data;
    if (typeof entityId !== "string" || !entityId.startsWith("automation.") || !isRecord(ns)) continue;
    const newAttrs = isRecord(ns.attributes) ? ns.attributes : {};
    const oldAttrs = isRecord(os) && isRecord(os.attributes) ? os.attributes : {};
    const last = newAttrs.last_triggered;
    if (typeof last !== "string" || last === oldAttrs.last_triggered) continue;
    const itemId = entityToItemId[entityId] ?? (typeof newAttrs.id === "string" ? newAttrs.id : entityId);
    out[itemId] = (out[itemId] ?? 0) + 1;
  }
  return out;
}
