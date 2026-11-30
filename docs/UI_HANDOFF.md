# UI handoff

Last updated: 30 Nov 2026, end of session. Read this first when continuing the UI.

- **Branch:** `ui-m8a` on `upstream` (Dhruv-Mishra-dm/hauntproof), created from `upstream/main`. Arnav is a collaborator on that repo; the fork `origin` (arnavsx3/hauntproof) is no longer used.
- **Git workflow:** `git fetch upstream && git switch -c ui-m8a upstream/main`. Commit often, push with `git push -u upstream ui-m8a`, open a PR into `main` in the same repo, and merge with "Create a merge commit" once CI is green.
- **PRs:** PR #1 (landing page and workspace shell) is merged into upstream `main` (merge commit 87f7673). M8a completion goes in a new PR from `ui-m8a`.
- **Specs:** `.kiro/specs/ui-shell` (M8a) and `.kiro/specs/haunted-twin-ui` (M8b).
- **Run it:** `corepack pnpm --filter @hauntproof/web dev` and open http://localhost:5173. `pnpm` is not on PATH on this machine, so prefix commands with `corepack`.
- **Checks:** `corepack pnpm typecheck`, `corepack pnpm --filter @hauntproof/web test`, `corepack pnpm --filter @hauntproof/web build`, `corepack pnpm --filter engine test`.

## Status

The UI is **not finished**. M8a is mostly built but is missing service seams, error states, persistence and almost all tests. M8b exists only as previews on mock data. The real engine integration is blocked on engine milestones (see "Blocked").

### Done

- Vite + React + Tailwind 4 app in `apps/web`, self-hosted Latin fonts, build-time CSP (Vite plugin in `vite.config.ts`), favicon.
- Design system in `src/styles/index.css`: tokens for both themes, `--on-accent`, one popover shadow, `.btn` (primary, secondary, ghost; sm, lg, icon), `.chip`, `.panel`, `.eyebrow`, reduced-motion rule. No gradients, blur, text-shadow or looping animation.
- Components: `Brand`, `ThemeToggle` (aria-pressed), `GhostGlyph` (all 4 classes), `PaneHeader`, `Drawer` (focus in, Escape, focus return), `CodeEditor` (textarea + scroll-synced gutter, severity dots, drag-and-drop), `DiagnosticsList`, `CoveragePanel`, `AssumptionsPanel` (static defaults), `FileImporter`, `SampleSelector`, `ReplayDrawer`.
- Landing (`src/features/landing`): hero, interactive lux-loop diagram (`LoopDiagram.tsx`), side-by-side YAML with shared entities, pipeline, EARS house rules mapped to ghost classes, supported/unknown table, CTA, footer.
- Workspace (`src/features/workspace`): header with sample selector, mock label, coverage chip, assumptions, theme, exit; Sources pane with real `parseAutomations` diagnostics and jump-to-line; Haunted twin pane drawing rooms from `layout.json` (`Floorplan.tsx`); Investigation pane with readouts, run button, status line, finding cards (`FindingCard.tsx`); bottom trace timeline; mobile tabs.
- Dev-only mock séance (`src/services/mockInvestigation.ts`, contains `HP_MOCK_MARKER`) loaded by dynamic import. In production the séance button is disabled with "The investigation engine is not connected in this build yet." and the marker is absent from `dist`.
- Hollow House sample in `fixtures/samples/hollow-house/` (3 automations, see "Known issues").
- Tests: `App.test.tsx` (landing renders, theme toggle) and `fileGate.test.ts`. 5 tests total.

## Next: M8a gaps (do these first, in order)

Task numbers refer to `.kiro/specs/ui-shell/tasks.md`.

1. **Service seams (7.1, 9.1).** Add `src/services/types.ts` with `ParserService`, `SpecCheckService`, `InvestigationService` and `InvestigationEvent` from `ui-shell/design.md`. Add `select.ts` (production: stubs; dev/test: mocks via dynamic import), `specCheckStub.ts`, `investigationStub.ts`, and a `ServicesContext`. Move the mock investigation behind the interface so `Workspace.tsx` no longer imports it directly. M8b swaps these for the worker without touching components.
2. **Run states (9.1, 9.2).** A `useInvestigation` reducer (idle, running, done, timeout, failed). Timeout shows the bound reached and "Raise budget". Failure shows "The séance was interrupted", Retry, and Copy diagnostics (`diagnosticsBlob`: engine version, budget, error, build mode only, no YAML or IDs). Cancel returns to idle within 500 ms. Add `timeout`, `failure` and `zero` scenarios to the mock.
3. **House-spec diagnostics (7.1).** Run the spec editor through `SpecCheckService` with a 300 ms debounce. Show results under a "House spec" heading with gutter markers, and a Mock label on mock entries.
4. **Coverage gutter markers (6.2).** `src/editor/markers.ts`: markers for opaque triggers and conditions ("Modelled as unknown (non-deterministic): <reason>"), opaque actions ("Modelled as a no-op: <reason>") and "Mode approximated as single". Make markers focusable with accessible labels (the gutter is currently `aria-hidden`; the diagnostics list is the only text equivalent).
5. **Persistence (11.2).** `src/store/workspaceStore.ts`: versioned keys (`hauntproof.workspace.v1`), type-guarded load, the only try/catch, `{saved: false}` on quota. Restore when no sample is requested, show a not-saved notice, add "Clear local data" with confirmation.
6. **Sample overwrite confirm (8.2).** Ask before a sample replaces edited text.
7. **Breakpoints (3.1).** The spec says ≥1280 px three panes, 900–1279 px Sources as a left drawer, and <900 px tabs. The code currently switches at Tailwind `lg` (1024 px) and has no drawer mode. Fix to match.
8. **Token table (2.1, 2.2).** `src/theme/tokens.ts` as typed data, plus a test that the CSS matches it and a WCAG AA contrast test.
9. **Tests (all tasks, 12.1, 12.2).** Add `test/helpers/fc.ts` (≥100 runs, seed printed). Add property tests 1–6 from `ui-shell/design.md` and the missing unit tests. Turn the manual dist greps into a Vitest build-output scan. Add Playwright config and e2e: keyboard-only flow, axe (no critical or serious, both themes), viewport sweep at 375/900/1280/1920, reduced-motion check, no network after load, production smoke.
10. **Spec decision.** Req 1.9 says the landing hero is a static placeholder until a real replay recording exists. The lux-loop diagram is interactive but labelled as an explanation. Either update the requirement or tone the diagram down. Ask Dhruv on the PR.

## Next: M8b work possible without the engine

Task numbers refer to `.kiro/specs/haunted-twin-ui/tasks.md`. Build these as pure modules against the frozen types and the mock data.

- **Worker protocol and client (1.1, 1.3)** with an honest "unavailable" state until the engine exists.
- **Trace projection and replay reducer (3.1–3.4).** Extract the state fold and playback logic now inside `ReplayDrawer.tsx` into `traceProjection.ts` and `replayReducer.ts`, with the property tests listed in the spec.
- **Fix drawer UI (7.2, 7.3)** against a typed mock `FixResult`. It must render `ghost_persists` for the `for:`-only lux fix and never call it fixed.
- **Export (8.1):** Markdown, patched YAML and versioned JSON serializers.
- **Share links (8.2):** URL-fragment encode/decode with a size cap and validation.

## Blocked on the engine

- Starting a real investigation needs the explorer (M4), monitors (M5) and causal annotation (M6). Fixes and re-verification need M7.
- Upstream currently has simulator tasks 1–3 only (`packages/engine/src/sim`). The engine's public entry `packages/engine/src/index.ts` exports only `parseAutomations` and the types.
- Until then the production build must keep the séance disabled and show no mock data.

## Known issues

- **Hollow House fixture is not the real P0-11 fixture.** It has 3 automations. `packages/engine/test/parse/hollowHouse.test.ts` expects 12–25, so do not un-skip it against this file.
- **`house.ears` grammar is a guess.** The EARS parser (M5) isn't built yet.
- **Mobile diagram text is small.** The step list beside it carries the same information as text.
- **Lockfile and CI pnpm versions differ.** The lockfile was regenerated with pnpm 12 locally and CI pins pnpm 10. Pushes to `ui-m8a` on `upstream` run CI directly, so no fork approval is needed.
