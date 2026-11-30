# Design Document: ui-shell

## Overview

M8a / P0-09: the first Hauntproof web app in `apps/web`. It delivers the Landing and Workspace screens, the textarea editors with real `parseAutomations` diagnostics, the coverage chip and panel, run controls and findings over a replaceable Investigation_Service, the Séance / Daylight themes, and the browser security rules. The engine beyond the Parser does not exist yet. The app therefore uses mocks only in development and test builds and honest "not available" stubs in the Production_Build. M8b swaps in the Web Worker engine behind the same interfaces.

Key decisions (from requirements, Decisions 1–7): textarea editors, Parser on the main thread behind `ParserService`, no mocks in production, hash routing with no router dependency, read-only layout text, fonts self-hosted from pinned `@fontsource/*` packages, and Tailwind CSS 4 through the official Vite plugin with semantic CSS-variable tokens.

## Architecture

| Concern | Choice | Reason |
|---|---|---|
| Bundler | Vite (React plugin) | Static output, `import.meta.env.MODE` for build flags, tree-shakes mock modules |
| UI | React + React DOM, TypeScript strict | Stack in `architecture-and-tech.md` |
| Styling | Tailwind CSS 4 via the official Vite plugin, with custom properties per Theme | Semantic utilities keep components consistent; the small custom CSS surface remains scannable for Banned_Styles |
| Icons | `lucide-react` (16/20 px, stroke 1.5) plus hand-drawn ghost glyph components | Req 13.5 |
| Unit / property tests | Vitest (jsdom), `@testing-library/react`, fast-check via a shared `test/helpers/fc.ts` (≥100 runs, seed printed) | Same runner as the engine |
| E2E | Playwright (Chromium), `@axe-core/playwright` | Req 15, 16 |

```mermaid
flowchart LR
  subgraph UI[React components]
    Landing --> Router
    Workspace --> Sources[Sources_Pane]
    Workspace --> Inv[Investigation_Pane]
    Workspace --> Header
  end
  Sources -->|text, debounced 300 ms| PS[ParserService]
  Sources -->|text, debounced 300 ms| SCS[SpecCheckService]
  Inv -->|IR, spec, Budget| IS[InvestigationService]
  PS --> Engine["@hauntproof/engine parseAutomations"]
  SCS -.prod.-> SpecStub[Spec_Check_Stub]
  SCS -.dev/test.-> SpecMock[Mock_Spec_Check]
  IS -.prod.-> InvStub[Investigation_Unavailable_Stub]
  IS -.dev/test.-> InvMock[Mock_Investigation_Service]
```

Service selection lives in one file, `src/services/select.ts`. It checks `import.meta.env.PROD`. In production it imports only the stubs; dev and test builds load mock modules with a dynamic `import()` inside a branch that Vite removes when `PROD` is a constant `true`. Components get services from a React context (`ServicesProvider`) and never import a concrete service (Req 4.6, 7.13). Tests inject mocks through the same provider.

Routing: a `useHashRoute()` hook maps `#/` to Landing and `#/investigate` to Workspace (Decision 4). An optional query `?sample=<id>` in the hash requests a sample load.

CSP: `index.html` carries `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">`. Vite emits module scripts as external files, so there are no inline scripts. The theme-before-paint step (Req 12.5) is the external module `public/theme-boot.js`, loaded in `<head>` before the app bundle. It reads `localStorage` inside try/catch and sets `data-theme` on `<html>`.

## Components and Interfaces

```
apps/web/
  index.html  vite.config.ts  tsconfig.json  vitest.config.ts  playwright.config.ts
  public/theme-boot.js
  src/
    main.tsx  App.tsx  route.ts
    styles/index.css  styles/fonts.css  styles/allowlisted.css
    theme/tokens.ts (token table as data, used by contrast and Tailwind token tests)  useTheme.ts
    services/types.ts  select.ts  ServicesContext.tsx
    services/parser.ts  specCheckStub.ts  investigationStub.ts
    services/mock/specCheckMock.ts  investigationMock.ts  fixtures.ts   (dev/test only)
    store/workspaceStore.ts  (localStorage wrapper, versioned keys)
    samples/index.ts  (import.meta.glob over repo fixtures, build time)
    import/fileGate.ts  (pure accept/reject decision)  useFileImport.ts
    editor/CodeEditor.tsx  Gutter.tsx  markers.ts (pure: IR → GutterMarker[])
    screens/Landing.tsx  Workspace.tsx
    workspace/Header.tsx  SourcesPane.tsx  DiagnosticsList.tsx  CoverageChip.tsx
      CoveragePanel.tsx  AssumptionsPanel.tsx  RunControls.tsx  FindingsList.tsx
      FindingCard.tsx  TwinPlaceholder.tsx  TimelinePlaceholder.tsx  Drawer.tsx
    icons/GhostGlyph.tsx
  test/  (Vitest)   e2e/ (Playwright)
```

Service interfaces (`src/services/types.ts`):

```ts
interface ParserService { parse(text: string): IR }            // wraps parseAutomations
interface SpecCheckService { check(text: string): Promise<Diagnostic[]>; isMock: boolean }
type InvestigationEvent =
  | { kind: "progress"; sequences: number; elapsedMs: number }
  | { kind: "done"; result: InvestigationResult }
  | { kind: "timeout"; bound: ExploredBound; assumptions: Assumptions }
  | { kind: "failed"; message: string };
interface InvestigationService {
  available: boolean; isMock: boolean; engineVersion: string;
  start(ir: IR, spec: string, budget: Budget, onEvent: (e: InvestigationEvent) => void): { cancel(): void };
}
```

The Investigation_Unavailable_Stub has `available: false` and a `start` that emits nothing. RunControls disables the button and shows Req 7.11's reason. The mock investigation service is scripted by a `scenario` (`findings | zero | timeout | failure | slow`), which tests and the dev scenario menu set. It emits progress events on a timer and honours `cancel` synchronously. All of its data is typed with the frozen types (Req 8.3), and the module begins with the comment `// MOCK DATA for UI development only. Not an engine result. HP_MOCK_MARKER` (Req 8.2, 8.4).

Pure helpers (property-testable):
- `markers.ts`: `gutterMarkers(ir): GutterMarker[]` and `referenceMarkers(ir)`, which gives the distinct (line, label) pairs from diagnostics, opaque nodes and approximated modes (Req 3.3, 3.7–3.9, 3.11).
- `fileGate.ts`: `shouldRead(name, size): {ok: true} | {ok: false, reason: "extension" | "size"}` (Req 6.2–6.7).
- `caseNumber(i)`: `Ghost ${String(i + 1).padStart(2, "0")}` (Req 9.7).
- `coverageText(c)` and the accessible name (Req 10.1–10.2, 10.6).
- `workspaceStore`: `save/load/clear` over an injected `Storage` (Req 12.4–12.6, 17).
- `diagnosticsBlob(...)`: engine version, budget, error message and build mode, and nothing else (Req 7.10).

Editor: `CodeEditor` is a `<textarea>` with a line-number gutter. A scroll-synced `<div>` renders line numbers and marker buttons as text nodes. `jumpTo(line, col)` computes the offset, calls `setSelectionRange` and focuses the textarea (Req 3.4, 10.5). Drop and paste go to `useFileImport`. Text never goes through `innerHTML` (Req 3.10, 16.6).

### Tailwind token boundary

`src/theme/tokens.ts` is the typed source of truth. `src/styles/index.css` imports Tailwind, maps the token variables through `@theme inline`, defines the `seance` and `daylight` variables, and owns reduced-motion behaviour. Components use semantic names such as `bg-bg`, `text-text`, `border-border`, `font-display`, and `font-mono` rather than literal colours. `allowlisted.css` is limited to the editor gutter, SVG geometry, native controls, and browser behaviours that cannot be expressed clearly with utilities. A build scan covers both generated and custom CSS.

### Visual identity: a forensic lab at night

- **Séance (default):** the near-black `--bg`, hairline `--border` panels and 10 px radii. The only saturated colour is `--ghost` for evidence, `--accent` for focus and the primary action, and `--warn` for approximations. Séance in M8a only switches colours (P0-Lite); floorplan dimming arrives in M8b.
- **Finding_Card as evidence tag:** a 1 px `--ghost` hairline border and a mono `Ghost 03` case number, shown like an evidence-bag label above an Instrument Serif title. Below that come the Ghost_Glyph and the class name, the violated EARS sentence quoted in `--text-2`, involved automation IDs in mono, and the disabled Replay / Fix buttons with their reasons.
- **Run_Controls as instrument readout:** labelled values (`SEQUENCES`, `ELAPSED`, `BUDGET`, `SEED`) in 12/16 Inter caps labels over JetBrains Mono `tabular-nums` values. Values change only when a progress event arrives. There is no bar, percentage or spinner.
- **Ghost_Glyphs:** 20 px, 1.5-stroke, `currentColor` line SVGs: two curved arrows, a door outline, an infinity sign, and a clock with a slash. Each has `aria-hidden` next to its text label.
- **Typography:** Instrument Serif for the landing title, Finding_Card titles and one pane heading at most (≤3 kinds per screen). Inter 14/20 for UI text. JetBrains Mono 13/20 for code, IDs and numbers.
- **Tailwind implementation:** the token table is the source of truth; generated utilities are semantic and user data never enters class names. The production scan covers Tailwind output and the allow-listed CSS surface.

## Data Models

- **Theme:** `"seance" | "daylight"`. Storage key `hauntproof.theme.v1`.
- **SavedWorkspace:** `{ v: 1, yaml: string, spec: string, sample: string | null }`. Storage key `hauntproof.workspace.v1`. It is validated on load with a type guard; anything invalid is treated as absent (Req 17.3).
- **SampleFixture:** `{ id, name, yaml, spec, layout: string | null }`. It is built by `import.meta.glob("../../../fixtures/samples/*/{automations.yaml,house.ears,layout.json}", { query: "?raw", eager: true })`. The list is empty until P0-11 adds fixtures, and `hollow-house` is present only if its folder exists (Req 1.4–1.5, 5.4).
- **GutterMarker:** `{ line: number, severity: "error" | "warning" | "info", label: string, source: "parser" | "spec" | "coverage", mock: boolean }`.
- **RunState:** `idle | running{sequences, elapsedMs} | done{result} | timeout{bound, assumptions} | failed{message}`. It is held by a `useInvestigation` reducer, so cancelling returns to `idle` synchronously (Req 7.7).
- **TokenTable:** `Record<Theme, Record<TokenName, hex>>`. The CSS entry maps this table to theme variables and Tailwind semantic utilities; tests ensure the CSS values, contrast checks, and generated utility names cannot drift apart (Req 12.1, 12.7).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies to the pure helpers listed above. Rendering, layout, CSP and network behaviour use example, scan and e2e tests instead.

### Property 1: Gutter markers match the reference derivation

For any IR (generated diagnostics with and without ranges, opaque triggers, conditions and actions, approximated modes), `gutterMarkers(ir)` has the same multiset of (line, label) pairs as `referenceMarkers(ir)`, with no duplicates. Every opaque trigger or condition label starts with "Modelled as unknown (non-deterministic): ", and every opaque action label starts with "Modelled as a no-op: ".

**Validates: Requirements 3.3, 3.7, 3.8, 3.9, 3.11**

### Property 2: File gate reads exactly the acceptable files

For any file name and any byte size, `shouldRead` returns ok if and only if the lower-cased name ends in `.yaml`, `.yml` or `.txt` and size ≤ 2,097,152. When `shouldRead` rejects a file, the importer never calls `FileReader` and leaves the editor text unchanged.

**Validates: Requirements 6.3, 6.4, 6.5, 6.7**

### Property 3: Findings list renders one ordered case per finding

For any list of 0–30 generated `Finding`s, the Findings_List renders exactly that many Finding_Cards, in input order, labelled `Ghost 01` … `Ghost NN`. Each card shows its class name text, its title and every involved automation ID.

**Validates: Requirements 9.1, 9.2, 9.7**

### Property 4: Coverage chip and panel agree with Coverage

For any `Coverage` with `total > 0`, the chip text is `Coverage ${supported}/${total}`, the status is warn if and only if `unsupported.length > 0`, and the panel lists exactly `unsupported.length` entries.

**Validates: Requirements 10.1, 10.2, 10.3, 10.6**

### Property 5: Workspace store round-trips

For any Theme, and for any workspace (YAML text up to the Size_Cap, arbitrary Unicode spec text, a sample name or null), saving to an in-memory `Storage` and loading returns an equal value. For any storage that throws or holds an invalid value, `load` returns absent without throwing to the caller, and the storage wrapper is the only catch site.

**Validates: Requirements 12.4, 12.6, 17.1, 17.3, 17.5**

### Property 6: Diagnostics blob contains no user data

For any IR, spec text and error message, the failure diagnostics text contains the engine version, budget and build mode, and contains no YAML line, no spec text and no entity or automation ID from the inputs. Generated IDs use a distinct alphabet, so a substring check is meaningful.

**Validates: Requirements 7.10**

## Error Handling

- **Parser:** `parseAutomations` never throws (ingest-and-ir), so `ParserService` adds no catch. Its diagnostics go straight to the list. INTERNAL_ERROR diagnostics appear as error entries.
- **Storage:** `workspaceStore` is the only module that catches, and it wraps only `localStorage` calls, which throw for expected reasons (disabled storage, quota). A read failure is silent. A quota failure on write returns `{saved: false}`, and the UI shows the inline notice (Req 17.6).
- **FileReader:** the `onerror` callback (not an exception) leads to an inline alert naming the file (Req 6.6).
- **Investigation:** `failed` events show "The séance was interrupted" with Retry and Copy diagnostics. `timeout` shows the bound and a "Raise budget" control that doubles `numRuns` for the next run. Error-recovery text contains no jokes (Req 14.4).
- **Spec check:** a rejected promise from the service is a bug, not an expected failure. It is not caught, so it surfaces in tests.

## Testing Strategy

- **Unit (Vitest + Testing Library, jsdom):** Landing actions and the disabled Hollow House state; RunControls states (empty, zero automations, prod stub reason, running counters, cancel ≤500 ms using fake timers); zero-finding, timeout and failure copy; Assumptions_Panel fields with units and A-ORD text; editor jump-to-line; Escape and focus return for drawers and panels; aria-live announcements; theme toggle `aria-pressed`.
- **Property (fast-check):** one test per property above, each ≥100 runs through `test/helpers/fc.ts`, with the seed printed on failure. Each test is tagged `// Feature: ui-shell, Property N: <title>`.
- **Static scans (Vitest over `dist/` after `vite build`):** no Banned_Style in the built CSS (Req 13.6); no `HP_MOCK_MARKER` in any production asset (Req 8.2); `index.html` has the CSP directives and no inline `<script>` body (Req 16.5); no `dangerouslySetInnerHTML` or `innerHTML` in `src/` (Req 16.6); token-table contrast check (Req 12.7); Forbidden_Word scan over rendered text of each screen state (Req 14.3).
- **E2E (Playwright, Chromium, against `vite preview` of a test-mode build):** the keyboard-only shell flow (Req 15.1); a request recorder asserting same-origin static assets only (Req 16.2–16.3); an axe scan with zero critical and serious violations across states and both themes (Req 15.4); `scrollWidth ≤ innerWidth` at 375/900/1280/1920 with the layout mode checked at each (Req 2); a reduced-motion snapshot showing computed transition durations of 0 (Req 13.9). A separate e2e smoke on the production build checks the disabled séance reason and that no Mock_Label is visible.
- No performance numbers are recorded in this milestone.
