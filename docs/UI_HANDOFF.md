# UI handoff

Last updated: 30 Nov 2026, late evening (`m8-polish`). Read this first when continuing the UI.

- **Branch:** `ui-m8a` on `upstream` (Dhruv-Mishra-dm/hauntproof), created from `upstream/main`. Arnav is a collaborator on that repo; the fork `origin` (arnavsx3/hauntproof) is no longer used.
- **Git workflow:** `git fetch upstream && git switch -c <branch> upstream/main`. Commit often, push with `git push -u upstream <branch>`, open a PR into `main` in the same repo, and merge with "Create a merge commit" once CI is green.
- **PRs:** PR #1 (landing page and workspace shell) merged into `main` (merge commit 87f7673). PR #3 (`ui-m8a`: M8a completion and the engine-independent M8b pieces) is https://github.com/Dhruv-Mishra-dm/hauntproof/pull/3.
- **Specs:** `.kiro/specs/ui-shell` (M8a) and `.kiro/specs/haunted-twin-ui` (M8b). Each `tasks.md` starts with a status table; boxes are ticked only when the task and its tests pass.
- **Run it:** `corepack pnpm --filter @hauntproof/web dev` and open http://localhost:5173. `pnpm` is not on PATH on this machine, so prefix commands with `corepack`. Dev builds show a "Scenario" menu in the header (findings, zero, timeout, failure, slow) for the mock séance.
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
1. **Fix Apply assumes a unified diff.** Apply and the patched-YAML download patch the editor text with `FixResult.diff` (`features/fixes/applyDiff.ts`). If M7 emits a different diff format, only that file changes.

## Blocked on the engine

- A real séance needs the explorer (M4), monitors (M5) and causal annotation (M6). Fixes and re-verification need M7. Upstream `packages/engine` has the parser and simulator pieces only.
- **Connecting M4 is two small edits** once `@hauntproof/engine` exports `explore`:
  1. `src/worker/engine.worker.ts`: `const handle = createEngineHandler({ explore, parseHouseSpec, collectKnownEntities }, (e) => self.postMessage(e), () => performance.now()); self.onmessage = ({ data }) => handle(data);`
  2. `select.ts`: `investigation: createWorkerInvestigationService({ createWorker: () => new Worker(new URL("../worker/engine.worker.ts", import.meta.url), { type: "module" }), engineVersion: ENGINE_VERSION })`.
  If the final `explore` signature differs from the explorer design, only the `EngineApi` types in `engineHandler.ts` change.
- Until then the production build keeps the séance disabled and shows no mock data.

## Known issues

- **Bundle size.** The production JS chunk is 600.36 kB (179.49 kB gzip) in the `m8-polish` build; Vite warns above 500 kB minified. The parser (yaml, zod) is most of it.
- **Lockfile and CI pnpm versions differ.** The lockfile was regenerated with pnpm 12 locally and CI pins pnpm 10. CI has passed on every push to `ui-m8a` so far.
