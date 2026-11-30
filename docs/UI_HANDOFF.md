# UI handoff

Last updated: 30 Nov 2026, end of session. Read this first when continuing the UI.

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

## Next: M8a leftovers

1. **OFL licence files (ui-shell 2.1).** Copy each `@fontsource/*` package's `LICENSE` into `dist/` (a small Vite plugin) and add it to the build scan.
2. **Landing tests (4.1).** Let `Landing` take an injected samples list, then test both Hollow House states.
3. **Spec decision (Req 1.9).** The landing hero is an interactive lux-loop explanation, not a static placeholder. Either update the requirement or tone the diagram down. Ask Dhruv on the PR.
4. **E2E in CI.** Add a job that runs `playwright install --with-deps chromium` and `pnpm -F @hauntproof/web e2e`.
5. **Icon sizes.** Req 13.5 says Lucide icons are 16 or 20 px. 12 icons still use 11–15 px: in `Landing.tsx` (6), `Floorplan.tsx` (4), `LoopDiagram.tsx` (1) and `SampleSelector.tsx` (1).

## Next: M8b work possible without the engine

- **SVG twin (haunted-twin-ui 4.x).** `projectTrace` already returns per-room lux, lights, sensors, doors and motion for any step. Build `Twin`/`Room`/`EntityGlyph` on it.
- **Split Timeline and CausalRow (5.x)** out of `ReplayDrawer.tsx`, and connect the bottom `TimelinePane` to the selected step.
- **Apply control in the fix drawer (7.2).** Needs patched YAML text; `FixResult` only has a diff and `patchedIr`.
- **Patched-YAML export (8.1)**, same dependency.

## Blocked on the engine

- A real séance needs the explorer (M4), monitors (M5) and causal annotation (M6). Fixes and re-verification need M7. Upstream `packages/engine` has the parser and simulator pieces only.
- `src/worker/engine.worker.ts` (haunted-twin-ui 1.2) has nothing to call yet. When it exists, pass a worker factory to `createWorkerInvestigationService` in `select.ts`; components need no change.
- Until then the production build keeps the séance disabled and shows no mock data.

## Known issues

- **Hollow House fixture is not the real P0-11 fixture.** It has 3 automations. `packages/engine/test/parse/hollowHouse.test.ts` expects 12–25, so do not un-skip it against this file.
- **`house.ears` grammar is a guess.** The EARS parser (M5) isn't built. The mock spec check only looks at the first words of each line.
- **Bundle size.** The production JS chunk is 551.41 kB (166.40 kB gzip) in the last build; Vite warns above 500 kB minified. The parser (yaml, zod) is most of it.
- **Lockfile and CI pnpm versions differ.** The lockfile was regenerated with pnpm 12 locally and CI pins pnpm 10. CI has passed on every push to `ui-m8a` so far.
