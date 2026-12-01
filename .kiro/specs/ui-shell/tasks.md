# Implementation Plan: ui-shell

## Status (30 Nov 2026, branch `m8-polish`)

A box is ticked only when every sub-item and its tests pass. The ordered list of what is left, and what is blocked on the engine, is in `docs/UI_HANDOFF.md`.

| Task | State |
|---|---|
| 1.1 Scaffold | Done. `test/helpers/fc.ts` (≥100 runs, prints `seed` and `path`, replay with `FC_SEED`/`FC_PATH`). |
| 2.1 Tokens, fonts | Done. A Vite plugin copies each `@fontsource/*` OFL licence to `dist/licenses/`, checked by the build scan. |
| 2.2 Theme toggle | Done, with the contrast test over `TEXT_PAIRS`. |
| 3.1 Routing, layout | Done: ≥1280 px three panes, 900–1279 px Sources drawer, <900 px tabs. |
| 4.1 Landing | Done, with `test/landing.test.tsx` on an injected samples list. Only the Hollow House enables its action. Icons are 16 px (Req 13.5). Req 1.9 now describes the shipped interactive lux-loop explanation and its "not a live result" label (UI owner's decision, 30 Nov). 1 Dec: `HeroReplay` plays `fixtures/golden/lux-loop.trace.json` when the build has it (lazy chunk via `src/goldenTrace.ts`, parsed by `heroTrace.ts`), tested in `test/heroReplay.test.tsx` on a trace recorded from the real explorer. |
| 6.1–6.3 Editor, diagnostics, coverage | Done, with properties 1 and 4 and focusable per-line gutter markers. |
| 7.1 Spec editor service | Done. |
| 8.1 File import | Done, with property 2 and the `onerror` test. |
| 8.2 Sample loader | Done, with the overwrite confirmation. |
| 9.1–9.2 Investigation service, run controls | Done, with property 6 and the cancel test. |
| 9.3 Findings | Done. Req 9.4 now matches the build: Replay opens the M8b replay drawer, and Fix is enabled when the fix service is available, otherwise disabled with "Available once fixes are connected." |
| 11.1 Assumptions, empty states | Done, with the Forbidden_Word scan. |
| 11.2 Persistence | Done, with property 5. |
| 12.1–12.2 Scans, e2e | Done: `test/buildOutput.test.ts` and `pnpm -F @hauntproof/web e2e` (11 tests). |
| 12.3 Journal | Done. |
| 13 Final checkpoint | Done on `m8-polish` (30 Nov): root typecheck, web Vitest 218 passed, engine Vitest 1,379 passed and 1 skipped, production build, and Playwright 12 passed with the installed Chrome. |

## Overview

Build the M8a web shell in `apps/web` with Vite, React, TypeScript and Tailwind CSS 4, following `design.md`. Work proceeds from scaffold and tokens, through the shell and editors, to services and states, and ends with e2e, accessibility and build-output checks. Engine types in `packages/engine/src/types.ts` are used unchanged. Dependencies are added with `pnpm add --save-exact`, and the lockfile is committed. Property tests use fast-check with at least 100 runs and print the seed on failure. Every task ends with a commit and a push of the `ui-m8a` branch to `upstream` (Dhruv-Mishra-dm/hauntproof); the fork `origin` is no longer used. Work lands through a PR into `main` in the same repo, merged with "Create a merge commit" once CI is green.

## Tasks

- [x] 1. Scaffold apps/web
  - [x] 1.1 Create the Vite + React + TS app and pin dependencies
    - In `apps/web`, run `pnpm add --save-exact react react-dom lucide-react @fontsource/instrument-serif @fontsource/inter @fontsource/jetbrains-mono` and `pnpm add --save-exact -D vite @vitejs/plugin-react @tailwindcss/vite tailwindcss typescript @types/react @types/react-dom vitest jsdom @testing-library/react @testing-library/user-event fast-check @playwright/test @axe-core/playwright`; add `@hauntproof/engine` as `workspace:*`
    - Add `index.html`, `vite.config.ts`, `tsconfig.json` (strict), `vitest.config.ts` (jsdom), `src/main.tsx` and `src/App.tsx`; add scripts `dev`, `build`, `build:test` (`vite build --mode test`), `preview`, `test` (`vitest --run`), `typecheck` and `e2e`
    - Add `test/helpers/fc.ts` (≥100 runs, seed printed on failure) and one smoke render test
    - Extend the root `typecheck` script so it also runs `pnpm -F @hauntproof/web typecheck`; confirm root `pnpm test` and `pnpm typecheck` pass
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 4.6, 7.13, 8.3_

- [x] 2. Tokens, fonts and themes
  - [x] 2.1 Tailwind token table, CSS and fonts
    - Write `src/theme/tokens.ts` with both Themes from doc 05 §2.1 and `src/styles/index.css` with `@import "tailwindcss"`, semantic `@theme inline` mappings, `[data-theme="seance"]`, `[data-theme="daylight"]`, and the reduced-motion layer; add a test that the CSS values equal the table and that all semantic utilities resolve from variables
    - Import the three fonts from `@fontsource/*` in `fonts.css` (self-hosted woff2), and make sure the OFL licence files are copied into `dist/`
    - Configure `@tailwindcss/vite` in `vite.config.ts`; add base styles: 2 px `--accent` focus ring, 120 ms ease-out transitions, and a reduced-motion override setting transitions and animations to none. Add a built-CSS scan for gradients, backdrop blur, text shadows, infinite animation, and unapproved shadow values
    - _Requirements: 12.1, 13.1, 13.8, 13.9, 15.2_
  - [x] 2.2 Theme toggle, boot script and contrast test
    - Add `public/theme-boot.js` (external, sets `data-theme` before paint, try/catch around `localStorage`), `useTheme` and a Theme_Toggle with `aria-pressed` on both options
    - Unit test: the contrast of every text/background pair in the token table meets AA, and `--text-3` is marked large/bold-only
    - Unit test: toggling switches `data-theme` and saves the Theme
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 12.2, 12.3, 12.4, 12.5, 12.7_

- [x] 3. App shell, hash routing and responsive layout
  - [x] 3.1 Routing and Workspace layout
    - Implement `route.ts` (`#/`, `#/investigate`, optional `?sample=`) with no router dependency
    - Build `Workspace.tsx` with Header, Sources_Pane, Twin_Placeholder, Investigation_Pane and Timeline_Placeholder; ≥1280 px three panes, 900–1279 px Sources as a left drawer with a labelled button, <900 px tabs "Twin", "Findings" and "Sources" with the timeline docked
    - Build `Drawer.tsx` with focus moved in, focus returned on close, and Escape to close
    - Add placeholder copy with no animation and no interactive control
    - Unit tests: route mapping, drawer focus and Escape, placeholder text
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 2.1, 2.2, 2.3, 2.5, 2.6, 15.7, 15.8_

- [x] 4. Landing screen
  - [x] 4.1 Landing content and actions
    - Add the Instrument Serif heading, the two actions, the trust strip (no HA agreement statement), the labelled lux-loop explanation (Req 1.9 as revised), and the footer with the supported subset, unsupported constructs and GitHub link
    - "Bring your own automations" opens the Workspace with empty editors and focus in the YAML_Editor; "Investigate the Hollow House" is enabled only when that Sample_Fixture exists, and otherwise disabled with the stated text
    - Unit tests for each criterion, including both Hollow House states with an injected samples list
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9_

- [x] 5. Checkpoint - Ensure all tests pass
  - Run `pnpm test`, `pnpm typecheck` and `pnpm -F @hauntproof/web build`; fix failures; ask the user if questions arise
  - Commit and push to `upstream` (`git push -u upstream ui-m8a`)

- [x] 6. YAML editor, real diagnostics and coverage
  - [x] 6.1 ParserService, CodeEditor and gutter
    - Add `services/types.ts`, `ServicesContext.tsx` and `services/parser.ts` wrapping `parseAutomations`, called with the full text after a 300 ms debounce
    - Build `CodeEditor` (textarea, line-number gutter, JetBrains Mono, `jumpTo(line, col)`) and `Gutter` with marker buttons labelled for hover, focus and screen readers
    - Unit tests: debounce with fake timers, plain-text rendering, jumpTo moves the caret
    - _Requirements: 3.1, 3.4, 3.10_
  - [x] 6.2 Marker derivation and Diagnostics_List
    - Implement `editor/markers.ts` (`gutterMarkers`, `referenceMarkers`) for diagnostics, opaque triggers, conditions and actions, and "mode approximated as single"
    - Build `DiagnosticsList` with severity icon and text, message, suggestion, line:col, the invalid-YAML snippet with "We can't read this line. HA can't either, probably.", and stub tag names; activating an entry calls `jumpTo`
    - Property test for Property 1 (`// Feature: ui-shell, Property 1: Gutter markers match the reference derivation`)
    - Unit tests on real `parseAutomations` output for invalid YAML, a `!secret` stub, an opaque trigger and an opaque action
    - _Requirements: 3.2, 3.3, 3.5, 3.6, 3.7, 3.8, 3.9, 3.11, 15.5_
  - [x] 6.3 Coverage chip and panel
    - Implement `coverageText`, `CoverageChip` (ok/warn status with icon, text and accessible name) and `CoveragePanel` (entries jump to line)
    - Property test for Property 4
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

- [x] 7. House-spec editor behind SpecCheckService
  - [x] 7.1 Spec editor, stub and mock
    - Add `specCheckStub.ts` (one info Diagnostic, "House-spec checking is not available in this build yet.") and `mock/specCheckMock.ts` with the mock source comment and `HP_MOCK_MARKER`
    - Add `services/select.ts` choosing stubs when `import.meta.env.PROD` and mocks otherwise (dynamic import)
    - Add a second `CodeEditor` for the spec, with diagnostics under the "House spec" heading and Mock_Label on mock entries
    - Unit tests: debounce call, stub output, mock labelling, selection by mode
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 8.1, 8.4_

- [x] 8. File import and sample loader
  - [x] 8.1 File gate and importer
    - Implement `import/fileGate.ts` (`shouldRead`) and `useFileImport` (paste, drop, picker with `accept=".yaml,.yml,.txt"`; `FileReader.readAsText` only after the gate passes; inline alerts for extension, size in bytes, and read failure)
    - Property test for Property 2, with a `FileReader` spy
    - Unit test: the `onerror` path leaves the text unchanged and shows the alert
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8_
  - [x] 8.2 Sample loader and selector
    - Implement `samples/index.ts` with `import.meta.glob` over `fixtures/samples/*/` (raw, eager); show an empty list when no fixtures exist
    - Build Sample_Selector and loader: replace both editors, run the Parser, show the name, confirm before overwriting edited text; show layout text read-only or "No layout loaded"
    - Unit tests with an injected samples list: load, name shown, confirmation, empty list
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5_

- [x] 9. Investigation service, run controls and findings
  - [x] 9.1 Stub, mock and run state
    - Add `investigationStub.ts` (`available: false`) and `mock/investigationMock.ts` (scenarios findings, zero, timeout, failure, slow; typed with frozen types; mock comment and `HP_MOCK_MARKER`)
    - Implement the `useInvestigation` reducer (idle, running, done, timeout, failed) and `diagnosticsBlob`
    - Property test for Property 6
    - _Requirements: 7.4, 7.10, 7.11, 7.12, 7.13, 8.3, 8.4_
  - [x] 9.2 RunControls
    - Build the instrument readout: "Hold a séance", "Budget 300 · seed 42", live sequences and elapsed values in mono tabular numerals, an enabled Cancel button while running, and no bar, percentage or spinner
    - Disabled states: empty YAML; "No automations parsed."; prod stub reason
    - Show the timeout bound with "Raise budget", and the failure heading with Retry and Copy diagnostics
    - Unit tests per state, and a cancel test that returns to idle within 500 ms using fake timers
    - _Requirements: 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 13.4_
  - [x] 9.3 FindingsList, FindingCard and ghost glyphs
    - Build `GhostGlyph` (four line glyphs, `aria-hidden` next to the label) and `FindingCard` (evidence tag: mono case number, `--ghost` hairline, glyph and class name, serif title, sentence, mono IDs, Replay and Fix as in Req 9.4 (revised), Mock_Label)
    - Add the `aria-live="polite"` announcer and the zero-findings copy built from `result.bound`, with "See assumptions"
    - Property test for Property 3; unit tests for aria-live and zero findings
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 8.1, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 13.3, 13.5, 15.5, 15.6_

- [x] 10. Checkpoint - Ensure all tests pass
  - Run `pnpm test`, `pnpm typecheck` and both builds; fix failures; ask the user if questions arise
  - Commit and push to `upstream` (`git push -u upstream ui-m8a`)

- [x] 11. Assumptions panel, empty states and persistence
  - [x] 11.1 Assumptions panel and empty states
    - Build `AssumptionsPanel` (all `Assumptions` fields with ms/lx units, A-ORD text, `ExploredBound`, or the "appear after a séance" note), opened from the Header info button and from "See assumptions"
    - Add the no-YAML empty state (with a sample control when one exists) and the no-spec empty state ("Add a rule →" focuses the Spec_Editor)
    - Unit tests for each, and a Forbidden_Word scan over the rendered text of every screen state
    - _Requirements: 11.1, 11.2, 11.3, 14.1, 14.2, 14.3, 14.4, 14.5_
  - [x] 11.2 Workspace store and Clear local data
    - Implement `store/workspaceStore.ts` over an injected `Storage` (versioned keys, type-guarded load, the only try/catch, `{saved: false}` on quota)
    - Wire debounced save, restore when no sample is requested, the not-saved notice, and "Clear local data" with confirmation
    - Property test for Property 5; unit tests for restore, clear and the quota notice
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)
    - _Requirements: 12.4, 12.6, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6_

- [x] 12. E2E, accessibility and build-output checks
  - [x] 12.1 Build-output and source scans
    - Add `index.html` CSP meta (`default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'` plus the directives in design.md)
    - Vitest scans over `dist/` from `vite build`: no `HP_MOCK_MARKER`, no Banned_Style in CSS, CSP present, no inline script; source scan for `dangerouslySetInnerHTML` and `innerHTML`; scan for skull icons and `<audio>`
    - _Requirements: 8.2, 13.6, 13.7, 16.5, 16.6_
  - [x] 12.2 Playwright flows
    - Configure Playwright (Chromium) against `vite preview` of the test-mode build, and add a separate project for the production build
    - Add a keyboard-only run of the shell flow, with a request recorder asserting same-origin static assets only and no request after load
    - Add an axe scan (zero critical and serious) of Landing and Workspace in the empty, loaded, running, findings and error states, in both Themes
    - Add a viewport sweep at 375/900/1280/1920 asserting `scrollWidth ≤ innerWidth` and the layout mode, plus a reduced-motion snapshot asserting zero transition durations
    - Production smoke: séance disabled with the stub reason, and no Mock_Label visible
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 15.1, 15.3, 15.4, 16.1, 16.2, 16.3, 16.4, 7.11_
  - [x] 12.3 Journal entry
    - Add a `docs/KIRO_JOURNAL.md` entry written only from real command outputs
    - Commit and push to `upstream` (`git push -u upstream ui-m8a`)

- [x] 13. Final checkpoint - Ensure all tests pass and the Tailwind build is clean
  - Run `pnpm test`, `pnpm typecheck`, both builds and `pnpm -F @hauntproof/web e2e`; fix failures; ask the user if questions arise
  - Commit and push to `upstream` (`git push -u upstream ui-m8a`)

## Notes

- All test sub-tasks are required; none are optional.
- Mocks exist only in development and test builds; task 12.1 proves none reach the Production_Build.
- Out of scope: the twin floorplan, replay, fix drawer, export, Web Worker wiring (M8b) and the sample fixtures themselves (P0-11).
- Record no performance numbers in this milestone.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "3.1"] },
    { "id": 3, "tasks": ["4.1", "6.1"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6.2", "6.3", "7.1", "8.1"] },
    { "id": 6, "tasks": ["8.2", "9.1"] },
    { "id": 7, "tasks": ["9.2", "9.3"] },
    { "id": 8, "tasks": ["10"] },
    { "id": 9, "tasks": ["11.1", "11.2", "12.1"] },
    { "id": 10, "tasks": ["12.2"] },
    { "id": 11, "tasks": ["12.3"] },
    { "id": 12, "tasks": ["13"] }
  ]
}
```
