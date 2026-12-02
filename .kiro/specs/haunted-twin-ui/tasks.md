# Implementation Plan: haunted-twin-ui

## Status (30 Nov 2026, branch `m8-polish`, after M4 merged to `main`)

The production app holds a real séance: the explorer runs in the engine Web Worker and its results drive the findings, twin, timeline and replay. Only fixes and re-verification (M7) are still blocked; see `docs/UI_HANDOFF.md`. A box is ticked only when the item and its tests pass.

| Task | State |
|---|---|
| 1.1 Protocol | `src/worker/protocol.ts` done (request/event unions, envelope validation). Engine type re-exports already existed. |
| 1.2 Worker entry | Done. `src/worker/engine.worker.ts` binds `engineHandler.ts` to `self` with the real `explore`, `parseHouseSpec` and `collectKnownEntities`, and `performance.now()` as the clock. The handler takes its types from `@hauntproof/engine` (no mirrored copies). Fix and reverify answer "not connected" until M7. Vite emits it as an ES module worker; the CSP adds `worker-src 'self'`. |
| 1.3 Worker client | Done. Cancel and restart also terminate the worker, because `explore` is synchronous and cannot read a cancel mid-run; handlers are detached first so queued messages cannot reach a newer run. `select.ts` adapts the browser `Worker` to `WorkerPort` (`messageerror` counts as a crash) and starts it on the first séance. |
| 1.4 Protocol tests | Done. Client tests with a fake worker; handler tests with a fake `explore` and with the real explorer (Hollow House: progress, then both P0 ghosts; Quiet House: 0 findings in 300 sequences), every event structured-cloned and envelope-checked. The real worker runs in Playwright against the production build. |
| 2.x Service handoff | Done. Production and `pnpm dev` use the worker service; `pnpm dev:mock` and test-mode builds keep the labelled mocks. A start is refused with a visible reason when there is no Worker API, when the YAML has parser errors (`yamlErrorReason`), or when there is no layout. Real results pass through unchanged (handler test). Playwright runs real séances on the Hollow House (both ghosts, replay to the first violation, axe, no network) and the Quiet House ("No ghosts found in 300 sequences…"). Real traces carry no `TraceStep.lux`, so the twin shows the room's latest lux sensor report, labelled "sensor", and takes the haunted room from the violated entity. The 10-minute lux loop is 1,205 steps: the causal list renders in 150-row chunks and has a Violation jump, and opening the drawer fell from about 1,100 ms to about 200 ms in the production build. |
| 3.1–3.4 Projection, replay reducer | Done, with properties and unit tests. |
| 4.x SVG twin | Done: `twinGeometry.ts` draws a floorplan (rooms tile one house outline with shared walls; a room alone on the last row spans the house; rooms stack in a 360-wide viewBox when the twin is under 480 px), property-tested for bounds and one glyph per entity in both modes. `twinModel.ts` (active edge, flip counter, lux aura, lux meter), `Twin`/`Room`/`EntityGlyph`: curved automation edge with an arrowhead and a fixed label slot, two-disc lux halo, per-room lux meter, one-shot sensor report pulse, Séance dims rooms the trace never touches. Tests in `test/twin.test.tsx` cover all four ghost classes, both themes, hostile layout text and no gradient/filter/SVG animation/inline style. |
| 5.x Timeline, causal list | Done: `Timeline.tsx` (channel lanes, one marker per step, controls, slider), `CausalList.tsx`/`CausalRow`. Twin, timeline, slider and causal list share one `select` callback. The bottom timeline pane opens the replay at a clicked step, and the drawer restores the last selected step per finding on reopen. Not pushed yet. |
| 6.x Replay drawer | Done. Twin and timeline added to the Replay tab; keyboard replay and axe in both themes pass in Playwright. Not pushed yet. |
| 7.1 Fix service | Interface, stub and mock done; worker requests blocked on M7. |
| 7.2–7.4 Fix drawer | Done against typed `FixResult`s. Apply patches the editor text from `FixResult.diff` (`features/fixes/applyDiff.ts`, property-tested), closes the drawer and shows a notice with Undo; a diff that no longer matches the text is refused with the line number. A `ghost_persists` or `new_ghost_introduced` outcome can be replayed in the Replay tab with a way back. Assumes M7 emits a unified diff against the source YAML, as the `FixResult.diff` comment says. |
| 8.1 Export | Done. Markdown and versioned JSON in the export panel; patched YAML from each fix card ("Download patched YAML", fixed name `hauntproof-patched-automations.yaml`), only once a `FixResult` exists. |
| House-spec service | Production and dev builds now use the real EARS engine (`services/specCheck.ts`, `parseHouseSpec` against the IR and layout entities). The scripted spec-check mock is removed. |
| 9.1–9.5 Gates | 9.1–9.3 ran on `m8-complete`: root typecheck, engine and web Vitest, production and test builds, output scans, and Playwright (keyboard, axe both themes including the replay drawer, viewport sweep, reduced motion, no network). 9.2 also covers the keyboard exorcise flow and axe on evidence replay, applied-fix notice and share-link states. 9.4 re-ran on 2 Dec 2026 at `629b8bd` after the zero-durations engine change: median 282 ms local production build and 432 ms deployed, raw runs in `docs/perf/2026-12-02-*.json`. 9.5 records the journal and release candidate from those outputs. |
| M6 annotations | Done (1 Dec). Protocol version 2: `done` carries one `FindingAnnotation` per finding (the engine's `TraceAnnotation`, or a plain reason). The worker calls `annotateCounterexample` with the explorer's IR and layout. Causal rows show the engine's line, trigger text, condition results with the values checked, outcome, report links and flip counts; the twin takes its edge, flip counter (windowed, automation flips only) and lux changes from the annotation, and every room's lux from `roomLux` (labelled "modelled"). Without an annotation the replay says why and falls back to the raw trace. Playback from before the violation now stops on it (the lux loop: step 49 of 1,205); Play again continues. |
| 8.2 Share links | Done: workspace-only payload in the fragment, 8,192-character cap, confirmation before replacing. |
| 8.3 Export menu | Done in `ExportPanel`, with download tests. |

## Overview

Implement M8b after `.kiro/specs/ui-shell` is complete. Work from typed contracts outward: public engine exports and worker protocol, service integration, trace projection, replay controls, SVG twin, causal explanation, fixes, export/share, and release gates. Do not build a second simulator in `apps/web`. Every task ends with focused validation; milestone checkpoints commit and push the working branch to `upstream` (Dhruv-Mishra-dm/hauntproof; the fork `origin` is no longer used), then open a PR into `main` in the same repo and merge it with "Create a merge commit" once CI is green.

## Tasks

- [x] 1. Contract and worker foundation
  - [x] 1.1 Re-export frozen UI-facing engine types from `packages/engine/src/index.ts`; add a versioned protocol module shared by the worker and client without importing DOM types.
  - [x] 1.2 Add `src/worker/engine.worker.ts` with start, cancel, fix, and reverify message handling. Keep the worker pure at the boundary, serializable, deterministic, and free of network/React code.
  - [x] 1.3 Add `src/services/workerClient.ts` with envelope validation, run/request IDs, cancellation, stale-message rejection, worker teardown, and a user-data-free failure diagnostics blob.
  - [x] 1.4 Add protocol unit tests and worker integration tests for progress, done, timeout, failure, cancel, crash, unknown version, malformed payload, and stale messages.
  - [x] 1.5 Commit and push to `upstream`.

- [x] 2. Investigation service handoff
  - [x] 2.1 Replace the M8a production unavailable investigation adapter with the worker-backed adapter while preserving `Investigation_Service` props and RunControls states.
  - [x] 2.2 Pass the latest parsed IR, house spec, layout, and Budget. Reject starts with parser errors or missing required layout data using visible actionable diagnostics.
  - [x] 2.3 Wire real `InvestigationResult`, timeout, and failure events into FindingsList, AssumptionsPanel, and the M8a bound/copy language. Remove only the connected-build placeholder; do not hide honest unavailable states in partial builds.
  - [x] 2.4 Add integration tests proving the worker result appears unchanged and cancellation returns to idle without later progress or findings.
  - [x] 2.5 Commit and push to `upstream`.

- [x] 3. Trace projection and replay reducer
  - [x] 3.1 Implement pure `traceProjection.ts` that folds a trace prefix into room/entity/lux state and returns event labels, selected step, and violation index.
  - [x] 3.2 Implement `replayReducer.ts` and `useReplay` with the defined state machine, bounded selection, stale timer cancellation, playback scale, pause, step, Home, End, close, and malformed-trace failure.
  - [x] 3.3 Add property tests for determinism, selected-index bounds, same-index projection equality, and reduced-motion discrete stepping. Log seeds and paths on failure.
  - [x] 3.4 Add unit tests for empty traces, invalid violation indexes, missing layout, non-monotonic input rejection, timer cleanup, and final-step completion.
  - [x] 3.5 Commit and push to `upstream`.

- [x] 4. SVG haunted twin
  - [x] 4.1 Implement deterministic geometry from `Layout` areas and entity IDs with fixed bounds and no user-controlled SVG markup.
  - [x] 4.2 Implement `Twin`, `Room`, and `EntityGlyph` with accessible names, titles, text values, selected state, light state, lux values, sensor reports, motion, doors, active automation edge, and cycle counter.
  - [x] 4.3 Add the text-equivalent twin summary and a layout-unavailable state. Verify every visual fact is present in the causal/list view too.
  - [x] 4.4 Add Tailwind semantic utilities for the pane/labels/states and keep SVG/native-control rules in the allow-listed stylesheet. Add tests for both themes and no-gradient/no-filter/no-animation output.
  - [x] 4.5 Add component and accessibility tests for all four ghost classes and representative layouts.
  - [x] 4.6 Commit and push to `upstream`.

- [x] 5. Timeline and causal chain
  - [x] 5.1 Implement the responsive Timeline with one marker per trace step, channel labels, time labels, selected state, Play/Pause/Step/Home/End, and a keyboard-operable selected-step control.
  - [x] 5.2 Implement `CausalList` and `CausalRow` with event, effect, trigger description, condition results, run outcome, caused-by link, and first-violation state.
  - [x] 5.3 Synchronize timeline, causal list, and twin selection through one reducer callback. Add `aria-current`, `aria-live` only for meaningful state changes, and full `aria-valuetext`.
  - [x] 5.4 Add the local-minimal badge only when `locallyMinimal === true`; test absent/false/true states.
  - [x] 5.5 Add keyboard, screen-reader, responsive, reduced-motion, and focus-return tests. Commit and push to `upstream`.

- [x] 6. Finding detail and replay workflow
  - [x] 6.1 Add `ReplayDrawer` with labelled tabs/actions, focus trap where needed, Escape, focus return, finding identity, bound, seed/path, assumptions entry point, and replay controls.
  - [x] 6.2 Wire FindingCard Replay to open the drawer with the selected Finding and preserve the FindingsList context.
  - [x] 6.3 Add tests for selecting each finding, closing/reopening, keyboard-only replay, malformed trace recovery, and no-layout replay.
  - [x] 6.4 Commit and push to `upstream`.

- [x] 7. Fix and re-verification drawer
  - [x] 7.1 Implement `Fix_Service` worker requests and typed pending/success/failure states per finding/template/request ID.
  - [x] 7.2 Implement `FixDrawer`, escaped line-numbered diff, rationale, assumptions, apply/re-run controls, stored replay outcome, and fresh bounded outcome.
  - [x] 7.3 Render `no_violation_in_bound`, `ghost_persists`, and `new_ghost_introduced` with bound/assumptions and the claims policy. Never call a `for:`-only lux fix fixed.
  - [x] 7.4 Add regression tests for stale fix results, missing service, fixed/persistent/new ghost copy, local replay, and `for_stabilisation`.
  - [x] 7.5 Commit and push to `upstream`.

- [x] 8. Export and share
  - [x] 8.1 Implement pure Markdown, patched-YAML, and versioned JSON report serializers with deterministic sections and safe fixed filenames.
  - [x] 8.2 Implement share payload schema, size cap, URL-fragment encode/decode, invalid/oversized rejection, confirmation, and no-network tests.
  - [x] 8.3 Add export menu states and download tests. Ensure share import never overwrites the current workspace without confirmation.
  - [x] 8.4 Commit and push to `upstream`.

- [x] 9. Frontend release gates
  - [x] 9.1 Run `pnpm -F @hauntproof/web test`, web typecheck, production build, test build, and engine tests. Fix failures before proceeding.
  - [x] 9.2 Run Playwright keyboard replay, axe across both themes and all drawer states, reduced-motion, viewport sweep at 375/900/1280/1920, focus return, export downloads, and no-horizontal-scroll tests.
  - [x] 9.3 Run production scans for mock markers, inline scripts, CSP, runtime network calls, unsafe HTML APIs, user-controlled SVG, banned styles, forbidden claims, remote fonts, and audio.
  - [x] 9.4 Run only the documented performance benchmark if the app is release-ready. Record real median output and machine/build details; otherwise leave the result unfilled. (Re-run at `629b8bd` on 2 Dec 2026 after the zero-durations engine change; raw output in `docs/perf/2026-12-02-*.json`: median 282 ms local production, 432 ms deployed.)
  - [x] 9.5 Add a journal entry from actual outputs, commit, push to `upstream`, and tag the release candidate only after every release blocker passes.

## Dependency graph

```mermaid
flowchart LR
  U[ui-shell M8a] --> W[worker contract]
  W --> I[investigation adapter]
  I --> P[trace projection + replay]
  P --> T[SVG twin]
  P --> C[timeline + causal list]
  T --> R[replay drawer]
  C --> R
  I --> F[fix + reverify]
  F --> X[export + share]
  R --> G[frontend release gates]
  F --> G
  X --> G
```

## Completion rule

This spec is complete only when the deployed build can load a real result, select a finding, replay its stored counterexample, explain each causal step in text, show the bound and assumptions, run the connected fix/re-verification path where implemented, export the evidence, and pass the accessibility/security/no-network gates. A mock or static screenshot does not satisfy completion.
