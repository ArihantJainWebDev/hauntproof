# UI handoff

Last updated: 30 Nov 2026, late evening (`m8-polish`). Read this first when continuing the UI.

- **Branch:** `ui-m8a` on `upstream` (Dhruv-Mishra-dm/hauntproof), created from `upstream/main`. Arnav is a collaborator on that repo; the fork `origin` (arnavsx3/hauntproof) is no longer used.
- **Git workflow:** `git fetch upstream && git switch -c <branch> upstream/main`. Commit often, push with `git push -u upstream <branch>`, open a PR into `main` in the same repo, and merge with "Create a merge commit" once CI is green.
- **PRs:** PR #1 (landing page and workspace shell) merged into `main` (merge commit 87f7673). PR #3 (`ui-m8a`: M8a completion and the engine-independent M8b pieces) is https://github.com/Dhruv-Mishra-dm/hauntproof/pull/3.
- **Specs:** `.kiro/specs/ui-shell` (M8a) and `.kiro/specs/haunted-twin-ui` (M8b). Each `tasks.md` starts with a status table; boxes are ticked only when the task and its tests pass.
- **Run it:** `corepack pnpm --filter @hauntproof/web dev` and open http://localhost:5173. The dev server now runs the real engine worker, like production. For the scripted mock séance (findings, zero, timeout, failure, slow, and the mock fix results) use `corepack pnpm --filter @hauntproof/web dev:mock`, which shows a "Scenario" menu in the header. `pnpm` is not on PATH on this machine, so prefix commands with `corepack`.
- **Checks before each push:** `corepack pnpm typecheck`, `corepack pnpm --filter @hauntproof/web test`, `corepack pnpm --filter @hauntproof/engine test`, `corepack pnpm --filter @hauntproof/web build`.
- **E2E:** `PLAYWRIGHT_CHANNEL=chrome corepack pnpm --filter @hauntproof/web e2e` uses the installed Google Chrome. Without the variable Playwright needs its own Chromium (`corepack pnpm --filter @hauntproof/web exec playwright install chromium`). The config builds and serves the test-mode build on port 4173 and the production build on 4174. CI runs typecheck and unit tests only, not e2e.

## Where things are

| Area | Files |
|---|---|
| Service seams | `src/services/types.ts`, `select.ts` (the only place that picks implementations), `ServicesContext.tsx`, `*Stub.ts`, `mock/*` (dev/test only, carry `HP_MOCK_MARKER`) |
| Run states | `src/state/investigationReducer.ts`, `src/features/investigation/useInvestigation.ts`, `RunControls.tsx`, `diagnosticsBlob.ts` |
| Workspace | `src/features/workspace/Workspace.tsx` (state and layout), `Header`, `SourcesPane`, `TwinPane`, `TimelinePane`, `useLayoutMode.ts` |
| Editor | `src/editor/CodeEditor.tsx`, `src/editor/markers.ts` |
| Persistence | `src/store/workspaceStore.ts` (the only storage catch site), `src/theme/useTheme.ts` |
| Tokens | `src/theme/tokens.ts` mirrors `src/styles/index.css` |
| Worker | `src/worker/protocol.ts`, `src/services/workerClient.ts` |
| Replay and fixes | `src/features/replay/*`, `src/features/fixes/*` |
| Export and share | `src/features/export/*` |
| Tests | `test/` (Vitest, `helpers/fc.ts`, `helpers/render.tsx`), `test/buildOutput.test.ts` (builds both modes and scans), `e2e/` (Playwright) |

## Decisions made this session

- **`MODE`, not `PROD`, guards the mocks.** `vite build --mode test` also sets `PROD`, so `select.ts` checks the literal `import.meta.env.MODE !== "production"`. The build scan proves the production output has no mock strings and the test-mode output does.
- **Raise budget doubles `numRuns` and `timeoutMs`.** The design said `numRuns` only, but a run that hit the time limit would hit it again.
- **"Bring your own automations" restores the saved workspace** when one exists (Req 17.2), with the notice "Restored your last workspace from this browser." It is empty and focused otherwise (Req 1.3).
- **One gutter button per marked line.** Its label lists every marker on that line, so the marker count from `gutterMarkers` (Property 1) can exceed the number of buttons.
- **Replay and Fix are enabled in dev/test builds** (ui-shell 9.3 asked for disabled buttons). They open the M8b drawer on mock data. Production shows no findings, so this never reaches users.
- **Reduced motion turns replay into manual stepping.** Play is removed; Next/Previous/Home/End and the slider remain.
- **Share links carry the workspace only** (`{v, yaml, spec, sample}`), not results. The recipient re-runs the séance. The encoded payload is capped at 8,192 characters (`SHARE_MAX_CHARS`). Links open behind a confirmation and the payload is removed from the address bar after reading.
- **After load, the app only fetches its own static files.** The e2e tests allow GETs of `/assets/*.{woff2,js,css}`, `/favicon.svg` and `/theme-boot.js` after load (fonts load lazily when a weight is first used) and fail on anything else.
- **The repo link on the landing page points at Dhruv-Mishra-dm/hauntproof.**

## Done on `m8-complete`
- **SVG twin** (`features/replay/Twin.tsx`, `Room.tsx`, `EntityGlyph.tsx`, `twinGeometry.ts`, `twinModel.ts`), in the twin pane and the replay drawer.
- **Timeline and causal list** split out (`Timeline.tsx`, `CausalList.tsx`, `channels.ts`). The bottom timeline pane opens the replay at a clicked step. The drawer remembers the selected step per finding.
- **Real house-spec check** in production and dev (`services/specCheck.ts`). The scripted spec mock is gone.
- **M8a leftovers:** OFL licences in `dist/licenses/`, Landing takes an injected samples list (tests in `test/landing.test.tsx`), icons are 16 px, and CI has an `e2e` job.
- **Editor rows are 24 px** (were 20 px). With real EARS diagnostics, adjacent gutter buttons failed axe `target-size`.

## Done on `m8-worker-fixes`
- Fix Apply with Undo, patched-YAML download, replay of a returned counterexample or new ghost, more e2e and axe states.

## Done on `m8-polish`
- **Workspace fits the window at 900 px and wider.** Panes scroll on their own (and are focusable, for axe `scrollable-region-focusable`), pane headers stay put, and the timeline stays docked. The house title is one compact row.
- **Twin as a floorplan.** Rooms share walls inside one house outline; glyph labels drop the domain and room prefix (`sensor.living_room_lux` reads "lux"); lux halo, lux meter, curved automation edge with an arrowhead, one-shot report pulse, and Séance dims untouched rooms. Rooms stack below 480 px so the text stays readable on a phone.
- **Twin pane** shows the ghost, its class and the violation step above the plan, and a "Replay Ghost 01" button below it. **Timeline pane** has one lane per channel, a time axis and a violation line.
- **Req 1.9 and Req 9.4 revised** to match the shipped landing explanation and the connected Replay button (UI owner's decision).
- The axe e2e test gets a 90 s timeout: it took 35.7 s on upstream main as well, over the 30 s default.

## Still open
1. **Fix Apply uses the engine's unified diff.** Apply and the patched-YAML download patch the current editor text with `FixResult.diff` (`features/fixes/applyDiff.ts`), so edits made after the séance are kept when the diff still matches, and Apply refuses otherwise.

## Real engine (M4) connected on `m8-polish`
- **Wiring.** `src/worker/engine.worker.ts` binds the handler with the real `explore` and `performance.now()`. `select.ts` starts it as a module worker on the first séance. Production and `dev` use it; `dev:mock`, `build:test` and Vitest use the mocks. The CSP has `worker-src 'self'`.
- **Starts are refused** with a visible reason when there is no Worker API (jsdom), when the YAML has parser errors, or when there is no layout.
- **Measured in the production build (Chrome, this laptop):** séance click to findings 274 ms including worker start; opening the 1,205-step poltergeist replay about 170–240 ms; one step change about 33 ms (two frames). Engine-side timing (about 89 ms) is Dhruv's figure.
- **Real traces differ from the mocks.** They carry no `TraceStep.lux`, so the twin shows the room's latest lux sensor report, labelled "sensor", and the haunted room comes from the violated entity. If the engine starts emitting `lux`, the twin uses modelled lux again without changes. The lux-loop trace runs the full 10-minute `Advance` (1,205 steps, violation at step 49), so the causal list renders in 150-row chunks and the timeline has a Violation jump.

## Blocked on the engine
- Nothing. Fixes and re-verification (M7) are connected: see "Fixes (M7) connected" below.
## Fixes (M7) connected
- **Protocol 3.** One `fix` request carries the séance's finding, findings, IR, the exact YAML text it was parsed from, spec, layout, budget and assumptions. The worker derives the monitors from the spec, calls `proposeFixes`, posts `fix-proposals`, then re-verifies each applicable template in engine order (`fix-progress` every 25 sequences, `fix-report` or `fix-template-failed`), then `fix-done`.
- **Own worker.** `createWorkerFixService` (`services/fixWorkerClient.ts`) starts a second instance of the engine worker, so a fix check and a séance never stop each other. A superseded or cancelled check terminates that worker.
- **UI.** `features/fixes/fixState.ts` holds one typed state per template (not applicable, queued, verifying, verified, failed) for one request ID. Cards are named by `templateName`, so `motion_clear_off` shows as "Turn off when motion clears" although its frozen id is `for_stabilisation`. The headline is `fixResult.outcome.kind`, followed by the engine's `verdictText`, both outcomes, and the pre-existing and new ghosts. Apply and Download appear only after a report.

## Known issues

- **Bundle size.** The main JS chunk is 607.18 kB (181.83 kB gzip) in the `m8-polish` build, plus the 351.29 kB engine worker chunk that loads on the first séance; Vite warns above 500 kB minified. The parser (yaml, zod) is most of it.
- **Lockfile and CI pnpm versions differ.** The lockfile was regenerated with pnpm 12 locally and CI pins pnpm 10. CI has passed on every push to `ui-m8a` so far.
