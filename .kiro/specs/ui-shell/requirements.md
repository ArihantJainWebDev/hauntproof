# Requirements Document

## Introduction

The ui-shell feature is milestone M8a / P0-09: the first version of the Hauntproof web app in `apps/web` (React + SVG, pnpm workspace). It covers the Landing screen (`/`), the Workspace screen (`/investigate`) with its three-pane layout and bottom timeline area, the automation YAML editor with real Parser diagnostics, the house-spec editor with diagnostics from a replaceable service, sample loading and file import, run controls, the findings list, the coverage chip and panel, the Daylight / Séance theme, empty and error states, accessibility, and the security rules that apply to the browser.

The temporal simulator, environment model, explorer and EARS engine do not exist in the app yet. The shell therefore talks to an Investigation_Service interface and a Spec_Check_Service interface. In this milestone those are backed by clearly labelled mocks (development and test builds) or by honest "not available in this build" stubs (Production_Build). M8b replaces them with the real engine in a Web Worker.

Sources: `docs/planning/05_UI_UX_DESIGN_SPECIFICATION.md` (all sections); `docs/planning/04_FINAL_MVP_SCOPE_AND_TIME_BUDGET.md` P0-09 and P0-Lite; `docs/planning/08_IMPLEMENTATION_ROADMAP.md` M8a; `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md` §4, §5 (REQ-P1, REQ-SEC1), §8; `.kiro/steering/ui-design.md`, `product.md`, `limitations.md`, `testing-and-security.md`, `architecture-and-tech.md`; `packages/engine/src/types.ts`; `.kiro/specs/ingest-and-ir/requirements.md`.

Constraints:
- All engine data shown in the UI uses the frozen types in `packages/engine/src/types.ts` (`IR`, `Diagnostic`, `Coverage`, `Finding`, `TraceStep`, `Budget`, `ExploredBound`, `Assumptions`, `InvestigationResult`). This spec does not change them.
- Out of scope (later spec `haunted-twin-ui`, M8b / P0-10): the SVG floorplan twin with lux auras and replay animation, timeline scrubbing over traces, the causal-chain panel, the fix drawer and re-verification, export, share links, and Web Worker wiring to the real explorer. The Workspace reserves the twin pane and the timeline area with static placeholders.
- Out of scope (P0-11): authoring the Hollow House and Quiet House fixtures. The Sample_Loader loads whatever sample fixture file exists in the repository at build time and never presents any other content as the Hollow House.
- Séance in this milestone is a colour theme only (P0-Lite). Dimming the floorplan during replay belongs to M8b.
- This spec sets no measured performance numbers. The budgets from doc 05 §6 are design targets; measured numbers are recorded only after they are actually measured.

Process constraints (recorded for the tasks phase, not product behaviour):
- After each task or chunk of related changes, commit and push to the `origin` remote. Never push to `upstream`.
- Add dependencies with pinned exact versions at install time (`pnpm add --save-exact`) and commit the lockfile. The web package uses React, React DOM, Vite, Tailwind CSS 4 with `@tailwindcss/vite`, Lucide React, self-hosted Fontsource fonts, and the test tooling. No CodeMirror in M8a per Decision 1; `comlink` arrives in M8b.
- Tests: Vitest unit tests for components and logic; fast-check property tests where a universal property exists, printing the seed on failure; Playwright (Chromium) e2e for the shell flow and the network assertion; an axe scan; a keyboard-only run; a reduced-motion snapshot; a viewport sweep at 375, 900, 1280 and 1920 px.
- At the end of the session, add an entry to `docs/KIRO_JOURNAL.md` written only from real outputs.

## Glossary

- **Web_App**: The React application in `apps/web`.
- **Production_Build**: The Web_App built for deployment (bundler production mode). Development and test builds are not Production_Builds.
- **Landing_Screen**: The screen at route `/` (doc 05 Screen 0).
- **Workspace_Screen**: The screen at route `/investigate` (doc 05 Screen 1).
- **Header**: The top bar of the Workspace_Screen: product name, Sample_Selector, Theme_Toggle, Coverage_Chip and an information button.
- **Sources_Pane**: The Workspace_Screen pane that holds the YAML_Editor, the Spec_Editor, the layout source entry and the Diagnostics_List.
- **Twin_Placeholder**: The static placeholder occupying the haunted-twin pane until M8b.
- **Investigation_Pane**: The Workspace_Screen pane that holds the Run_Controls and the Findings_List.
- **Timeline_Placeholder**: The static placeholder occupying the bottom timeline area until M8b.
- **YAML_Editor**: The editor for automation YAML: a textarea with a line-number gutter (P0-Lite, Decision 1).
- **Spec_Editor**: The editor for the EARS house spec, with the same gutter behaviour as the YAML_Editor.
- **Gutter_Marker**: An icon in an editor gutter at a source line, with a text label available on hover, on focus and to screen readers.
- **Diagnostics_List**: The list in the Sources_Pane of every Diagnostic for the YAML_Editor and the Spec_Editor.
- **Parser**: `parseAutomations(text: string): IR` exported by `@hauntproof/engine`, specified in `.kiro/specs/ingest-and-ir/requirements.md`.
- **Parse_Debounce**: 300 ms after the last edit in the YAML_Editor or the Spec_Editor.
- **Spec_Check_Service**: The interface the Web_App calls to obtain Diagnostics for house-spec text. It returns `Diagnostic[]` for a string.
- **Spec_Check_Stub**: The Spec_Check_Service used in the Production_Build until M5. It returns exactly one info Diagnostic with the message "House-spec checking is not available in this build yet."
- **Mock_Spec_Check**: A Spec_Check_Service used only in development and test builds. It returns scripted Diagnostics for scripted inputs.
- **Investigation_Service**: The interface the Web_App calls to run a séance. It accepts an `IR`, house-spec text and a `Budget`; it emits progress events (sequences explored, elapsed milliseconds); it completes with an `InvestigationResult`, a timeout result carrying the `ExploredBound` reached, or a failure; and it accepts a cancel request.
- **Investigation_Unavailable_Stub**: The Investigation_Service used in the Production_Build until M8b. It reports that the engine is not available and emits no progress events and no results.
- **Mock_Investigation_Service**: An Investigation_Service used only in development and test builds. It returns scripted `InvestigationResult` data shaped by the frozen types, and can script progress, completion, zero findings, timeout and failure.
- **Mock_Label**: The visible text "Mock data" with an info icon.
- **Run_Controls**: The "Hold a séance" button, the budget and seed readout, the live counters and the Cancel button.
- **Default_Budget**: `numRuns` 300, `maxCommands` 20, `timeoutMs` 8000, `seed` 42 (03 §3.4).
- **Findings_List**: The list of Finding_Cards in the Investigation_Pane.
- **Finding_Card**: The card for one `Finding`: case number, ghost-class glyph, ghost-class name, title, violated sentence, involved automation IDs, and Replay and Fix buttons.
- **Case_Number**: The label "Ghost NN" on a Finding_Card, where NN is the 1-based position of the Finding in `InvestigationResult.findings`, zero-padded to two digits.
- **Ghost_Glyph**: The custom line icon for a ghost class: two curved arrows (poltergeist), a door outline (phantom), an infinity sign (runaway), a clock with a slash (unmet response).
- **Coverage_Chip**: The Header chip showing `Coverage <supported>/<total>` from the Parser's `Coverage`.
- **Coverage_Panel**: The panel listing every `CoverageItem` in `Coverage.unsupported` with its automation ID, reason and line.
- **Assumptions_Panel**: The panel listing the `Assumptions` and `ExploredBound` of the latest `InvestigationResult` or timeout result.
- **Theme_Toggle**: The Daylight | Séance control in the Header.
- **Theme**: One of `seance` (dark, the default) or `daylight` (light), each with the colour tokens of doc 05 §2.1.
- **Sample_Selector**: The Header control that names the loaded workspace and lists the available samples.
- **Sample_Loader**: The component that loads a sample fixture's YAML, house spec and layout into the editors.
- **Sample_Fixture**: A sample house bundled at build time from a fixture file in the repository. The Hollow House Sample_Fixture exists only if its fixture file exists (P0-11).
- **File_Importer**: The paste, drag-and-drop and file-picker paths that put file text into the YAML_Editor.
- **Size_Cap**: 2,097,152 bytes, the same cap the Parser enforces (ingest-and-ir Requirement 2).
- **Accepted_Extension**: `.yaml`, `.yml` or `.txt`, compared case-insensitively.
- **Workspace_Store**: The optional `localStorage` save of the last workspace (YAML text, spec text, selected sample name) and the selected Theme.
- **Forbidden_Word**: "safe", "guaranteed" or "AI-powered", matched case-insensitively as whole words.
- **Banned_Style**: Any of: a CSS `linear-gradient`, `radial-gradient` or `conic-gradient` value; `backdrop-filter`; `text-shadow`; an `animation-iteration-count` of `infinite`; a `box-shadow` other than the single popover shadow token.
- **Viewport_Widths**: 375, 900, 1280 and 1920 px.

## Requirements

### Requirement 1: Landing screen

**User Story:** As a Home Assistant power user arriving for the first time, I want to see what Hauntproof does and start in one click, so that I can decide quickly whether it helps me.

#### Acceptance Criteria

1. WHEN the route `/` is opened, THE Web_App SHALL show the Landing_Screen with the heading "Find the ghosts that live between your automations." set in Instrument Serif.
2. THE Landing_Screen SHALL show two primary actions labelled "Investigate the Hollow House" and "Bring your own automations".
3. WHEN "Bring your own automations" is activated, THE Web_App SHALL open the Workspace_Screen with empty editors and the focus in the YAML_Editor.
4. WHEN "Investigate the Hollow House" is activated and the Hollow House Sample_Fixture exists, THE Web_App SHALL open the Workspace_Screen with that Sample_Fixture loaded.
5. IF the Hollow House Sample_Fixture does not exist in the build, THEN THE Landing_Screen SHALL show "Investigate the Hollow House" as disabled, with the visible text "The Hollow House sample is not in this build yet."
6. THE Landing_Screen SHALL show a trust strip with the text "Runs entirely in your browser. Nothing is uploaded."
7. THE Landing_Screen SHALL omit the Home Assistant agreement statement ("Agrees with real Home Assistant on N/N tested scenarios") in this milestone, because the agreement harness has not run.
8. THE Landing_Screen SHALL show a footer with the supported subset, the main unsupported constructs, and a link to the GitHub repository.
9. THE Landing_Screen SHALL show, below the hero heading, an interactive explanation of the Hollow House lux loop built from the sample's automations, labelled "An explanation built from the sample's automations, not a live result.", and SHALL NOT present it as a replay recording or a live result. (Revised on 30 Nov 2026 by the UI owner. The earlier wording asked for a static placeholder.) WHEN the build bundles `fixtures/golden/lux-loop.trace.json` (real engine output), THE Landing_Screen SHALL also play that recorded counterexample on the floorplan as a silent loop of about 6 seconds, labelled with the file's provenance label and seed, with a visible Pause control, and SHALL describe the flips and trace length in text. WHILE reduced motion is requested, it SHALL NOT play on its own and SHALL show the violating step, or the last recorded step when the file records no violation. The replay starts from the file's `initialStates` when present. Without the file, only the labelled explanation is shown. (Added on 1 Dec 2026.)

### Requirement 2: Workspace layout and responsive behaviour

**User Story:** As a user on any screen size, I want the workspace to fit my screen, so that I can work without scrolling sideways.

#### Acceptance Criteria

1. WHILE the viewport width is 1280 px or wider, THE Workspace_Screen SHALL show the Header, the Sources_Pane, the Twin_Placeholder and the Investigation_Pane side by side, and the Timeline_Placeholder below them.
2. WHILE the viewport width is from 900 px to 1279 px, THE Workspace_Screen SHALL show the Twin_Placeholder and the Investigation_Pane side by side and show the Sources_Pane as a left drawer opened by a labelled button.
3. WHILE the viewport width is below 900 px, THE Workspace_Screen SHALL show a single column with tabs labelled "Twin", "Findings" and "Sources", and keep the Timeline_Placeholder docked at the bottom.
4. WHEN the page is rendered at each of the Viewport_Widths, THE Web_App SHALL produce a document whose scroll width is no greater than the viewport width.
5. THE Twin_Placeholder SHALL show the text "The haunted twin appears here once a séance has a ghost to replay." and contain no animation.
6. THE Timeline_Placeholder SHALL show a static empty track and contain no interactive control in this milestone.

### Requirement 3: Automation YAML editor with real diagnostics

**User Story:** As a user pasting my automations, I want to see exactly which lines Hauntproof cannot read or model, so that I can fix them or understand the limits.

#### Acceptance Criteria

1. WHEN the YAML_Editor text changes, THE Web_App SHALL call the Parser with the full editor text once the Parse_Debounce has elapsed with no further edit.
2. WHEN the Parser returns an IR, THE Web_App SHALL show every Diagnostic from `IR.diagnostics` in the Diagnostics_List with a severity icon, the severity as text, the message, the suggestion when present, and the 1-based line and column when a `range` is present.
3. WHEN a Diagnostic has a `range`, THE YAML_Editor SHALL show a Gutter_Marker at the start line of the range whose label is the Diagnostic message.
4. WHEN a Diagnostics_List entry with a `range` is activated, THE Web_App SHALL move the YAML_Editor caret to the start line and column of the range and focus the YAML_Editor.
5. IF the Parser returns an error Diagnostic for invalid YAML, THEN THE Diagnostics_List SHALL show the line, the column, the text of that source line as a snippet, and the text "We can't read this line. HA can't either, probably."
6. WHEN the Parser returns a Diagnostic that states a value was stubbed, THE Diagnostics_List SHALL show that Diagnostic with the tag name as the Parser wrote it.
7. WHEN an automation in the IR contains an opaque trigger or opaque condition with a `range`, THE YAML_Editor SHALL show a warning Gutter_Marker at that line labelled "Modelled as unknown (non-deterministic): <reason>".
8. WHEN an automation in the IR contains an opaque action with a `range`, THE YAML_Editor SHALL show a warning Gutter_Marker at that line labelled "Modelled as a no-op: <reason>".
9. WHEN a `CoverageItem` has the reason "mode approximated as single" and a `range`, THE YAML_Editor SHALL show a warning Gutter_Marker at that line labelled "Mode approximated as single".
10. THE YAML_Editor SHALL show line numbers in its gutter, render the text in JetBrains Mono, and keep the text as plain text with no HTML interpretation.
11. FOR ALL IR values, THE number of YAML_Editor Gutter_Markers SHALL equal the number of distinct (line, label) pairs derived from `IR.diagnostics` with a `range` and from the opaque nodes and approximated modes with a `range` (model-based property against a reference function).

### Requirement 4: House-spec editor behind a replaceable service

**User Story:** As a user writing house rules, I want to see problems in my rules where I typed them, so that I can correct them once checking is available.

#### Acceptance Criteria

1. WHEN the Spec_Editor text changes, THE Web_App SHALL call the Spec_Check_Service with the full editor text once the Parse_Debounce has elapsed with no further edit.
2. WHEN the Spec_Check_Service returns Diagnostics, THE Web_App SHALL show them in the Diagnostics_List and as Spec_Editor Gutter_Markers with the same rules as Requirement 3.2, 3.3 and 3.4, under a group heading "House spec".
3. WHERE the build is a Production_Build, THE Web_App SHALL use the Spec_Check_Stub as the Spec_Check_Service.
4. WHERE the build is a development or test build, THE Web_App SHALL use the Mock_Spec_Check as the Spec_Check_Service.
5. THE Spec_Editor SHALL show line numbers in its gutter, render the text in JetBrains Mono, and keep the text as plain text.
6. THE Web_App SHALL depend on the Spec_Check_Service only through its interface, so that M5 replaces the Spec_Check_Stub without changes to Spec_Editor components.

### Requirement 5: Sample loading

**User Story:** As a user evaluating Hauntproof, I want to load a sample house in one click, so that I can see an investigation without writing YAML.

#### Acceptance Criteria

1. WHEN a Sample_Fixture is selected in the Sample_Selector or activated from the Landing_Screen, THE Sample_Loader SHALL replace the YAML_Editor text with the fixture's automation YAML and the Spec_Editor text with the fixture's house spec.
2. WHEN a Sample_Fixture is loaded, THE Web_App SHALL run the Parser on the loaded YAML and show the Coverage_Chip.
3. WHEN a Sample_Fixture is loaded, THE Sample_Selector SHALL show the fixture's name.
4. THE Sample_Loader SHALL list only Sample_Fixtures whose fixture files exist in the repository at build time.
5. IF a Sample_Fixture would replace editor text that the user has edited since the last load, THEN THE Web_App SHALL ask for confirmation before replacing the text.

### Requirement 6: File import

**User Story:** As a user with an `automations.yaml` file, I want to drop or pick the file, so that I do not need to copy and paste it.

#### Acceptance Criteria

1. THE File_Importer SHALL accept text pasted into the YAML_Editor, a file dropped onto the YAML_Editor, and a file chosen from a file picker opened by a labelled button.
2. THE file picker SHALL restrict selection to files with an Accepted_Extension.
3. IF a dropped or picked file does not have an Accepted_Extension, THEN THE File_Importer SHALL leave the YAML_Editor text unchanged and show an inline alert naming the file and the accepted extensions `.yaml`, `.yml` and `.txt`.
4. IF a dropped or picked file has a size in bytes greater than the Size_Cap, THEN THE File_Importer SHALL leave the YAML_Editor text unchanged, SHALL NOT read the file content, and SHALL show an inline alert stating the Size_Cap and the file size, both in bytes.
5. WHEN a dropped or picked file has an Accepted_Extension and a size no greater than the Size_Cap, THE File_Importer SHALL read the file with `FileReader` as text and replace the YAML_Editor text with the result.
6. IF reading a file with `FileReader` fails, THEN THE File_Importer SHALL leave the YAML_Editor text unchanged and show an inline alert naming the file and stating that the file could not be read.
7. FOR ALL file names and byte sizes, THE File_Importer SHALL read the file if and only if the name has an Accepted_Extension and the size is no greater than the Size_Cap (property test).
8. THE File_Importer SHALL treat file content as data only and SHALL NOT evaluate or render it as HTML.

### Requirement 7: Run controls

**User Story:** As a user, I want to start and cancel a séance and see honest progress, so that I know what the search is doing.

#### Acceptance Criteria

1. THE Run_Controls SHALL show a button labelled "Hold a séance" and a readout "Budget <numRuns> · seed <seed>" using the Default_Budget.
2. WHILE the YAML_Editor text is empty, THE Run_Controls SHALL show "Hold a séance" as disabled.
3. WHILE the latest Parser result has zero automations, THE Run_Controls SHALL show "Hold a séance" as disabled with the visible reason "No automations parsed."
4. WHEN "Hold a séance" is activated, THE Web_App SHALL start the Investigation_Service with the latest IR, the Spec_Editor text and the Default_Budget.
5. WHILE a séance is running, THE Run_Controls SHALL show the sequences explored and the elapsed time taken from the latest progress event of the Investigation_Service, in JetBrains Mono with tabular numerals.
6. WHILE a séance is running, THE Run_Controls SHALL show an enabled Cancel button.
7. WHEN Cancel is activated, THE Web_App SHALL send a cancel request to the Investigation_Service and return the Run_Controls to the idle state within 500 ms.
8. THE Run_Controls SHALL show progress only as values received from the Investigation_Service, and SHALL NOT show a progress bar, a percentage, or a looping spinner.
9. IF the Investigation_Service returns a timeout result, THEN THE Investigation_Pane SHALL show the explored bound reached (sequences and maximum commands) and a control to raise the budget.
10. IF the Investigation_Service fails, THEN THE Investigation_Pane SHALL show the heading "The séance was interrupted", a Retry button, and a copy button for a diagnostics text containing the engine version, the budget, the error message and the build mode, and no YAML text, spec text or entity IDs.
11. WHERE the build is a Production_Build, THE Web_App SHALL use the Investigation_Unavailable_Stub as the Investigation_Service and show "Hold a séance" as disabled with the visible reason "The investigation engine is not connected in this build yet."
12. WHERE the build is a development or test build, THE Web_App SHALL use the Mock_Investigation_Service as the Investigation_Service.
13. THE Web_App SHALL depend on the Investigation_Service only through its interface, so that M8b replaces the stub and the mock with the Web Worker engine without changes to Run_Controls or Findings_List components.

### Requirement 8: Mock data is labelled and excluded from production

**User Story:** As a judge or user, I want to know that every result I see is real, so that I can trust the tool.

#### Acceptance Criteria

1. WHILE the Mock_Investigation_Service or the Mock_Spec_Check is in use, THE Web_App SHALL show the Mock_Label in the Header and on every Finding_Card and Diagnostics_List entry that the mock produced.
2. THE Production_Build output SHALL contain no module of the Mock_Investigation_Service or the Mock_Spec_Check and no scripted mock data, verified by a build-output test that searches for a marker string present only in mock modules.
3. THE Mock_Investigation_Service SHALL return only data that conforms to the frozen types in `packages/engine/src/types.ts`, checked by the TypeScript compiler.
4. THE mock modules SHALL carry a source comment stating that the data is mock data for UI development and is not an engine result.

### Requirement 9: Findings list

**User Story:** As a user, I want each ghost presented as a clear piece of evidence, so that I can see what broke and which automations were involved.

#### Acceptance Criteria

1. WHEN the Investigation_Service completes with an `InvestigationResult`, THE Findings_List SHALL show one Finding_Card per `Finding`, in the order of `InvestigationResult.findings`.
2. THE Finding_Card SHALL show the Case_Number, the Ghost_Glyph and the ghost-class name as text ("Poltergeist", "Phantom", "Runaway" or "Unmet response"), the `title`, the `violation.sentence`, and each ID in `involvedAutomationIds`.
3. THE Finding_Card SHALL render the title in Instrument Serif and entity IDs and automation IDs in JetBrains Mono as text nodes.
4. THE Finding_Card SHALL show Replay and Fix buttons. Replay SHALL open the replay drawer from `haunted-twin-ui`. Fix SHALL be enabled when the fix service is available, and otherwise disabled with the visible reason "Available once fixes are connected." (Revised on 30 Nov 2026: M8b connected Replay, so the M8a disabled state no longer applies.)
5. WHEN new Finding_Cards are added to the Findings_List, THE Web_App SHALL announce each new finding's class and title through an `aria-live="polite"` region.
6. WHEN the Investigation_Service completes with zero findings, THE Findings_List SHALL show "No ghosts found in <sequences> sequences of ≤<maxCommands> events. That's a bound, not a blessing. See assumptions.", using `InvestigationResult.bound`, where "See assumptions" opens the Assumptions_Panel.
7. FOR ALL lists of Findings, THE Findings_List SHALL render exactly one Finding_Card per Finding with Case_Numbers `Ghost 01` to `Ghost NN` in order (property test).

### Requirement 10: Coverage chip and coverage panel

**User Story:** As a user, I want to see how much of my configuration was modelled, so that I know how far to trust the result.

#### Acceptance Criteria

1. WHEN the Parser returns an IR with `Coverage.total` greater than 0, THE Header SHALL show the Coverage_Chip with the text `Coverage <supported>/<total>`.
2. WHILE `Coverage.unsupported` has one or more items, THE Coverage_Chip SHALL use the warn status with a warning icon and the accessible name "Coverage <supported> of <total>, <n> constructs not modelled".
3. WHILE `Coverage.unsupported` has zero items and `Coverage.total` is greater than 0, THE Coverage_Chip SHALL use the ok status with a check icon.
4. WHEN the Coverage_Chip is activated, THE Web_App SHALL open the Coverage_Panel listing each `CoverageItem` with its `automationId`, its `reason` and its start line when a `range` is present.
5. WHEN a Coverage_Panel entry with a `range` is activated, THE Web_App SHALL move the YAML_Editor caret to that line and focus the YAML_Editor.
6. FOR ALL IR values with `Coverage.total` greater than 0, THE Coverage_Chip text SHALL equal `Coverage ${supported}/${total}` and the Coverage_Panel SHALL list exactly `Coverage.unsupported.length` entries (property test).

### Requirement 11: Assumptions panel

**User Story:** As a user, I want the modelling assumptions and search bound one click away, so that a result of "no ghosts" is not mistaken for a guarantee.

#### Acceptance Criteria

1. WHEN the information button in the Header or the "See assumptions" link is activated, THE Web_App SHALL open the Assumptions_Panel.
2. WHILE an `InvestigationResult` or a timeout result exists, THE Assumptions_Panel SHALL list every field of its `Assumptions` with units (ms, lx), the ordering assumption described as "A-ORD: cascades processed first-in, first-out at the same instant (our assumption, not documented by Home Assistant)", and the `ExploredBound` fields.
3. WHILE no `InvestigationResult` or timeout result exists, THE Assumptions_Panel SHALL state that assumptions and bounds appear after a séance.

### Requirement 12: Daylight and Séance themes

**User Story:** As a user, I want a calm dark investigation mode and a clean light report mode, so that I can work at night and take readable screenshots.

#### Acceptance Criteria

1. THE Web_App SHALL define every colour from the tokens in doc 05 §2.1 for both Themes, and SHALL use `seance` as the default Theme.
2. WHEN the Theme_Toggle is activated, THE Web_App SHALL switch between `seance` and `daylight` and apply the new Theme to the Landing_Screen and the Workspace_Screen within one rendered frame.
3. THE Theme_Toggle SHALL expose the current Theme to assistive technology as the pressed or selected state of the "Daylight" and "Séance" options.
4. WHEN a Theme is selected and the Workspace_Store is writable, THE Web_App SHALL save the Theme in the Workspace_Store.
5. WHEN the Web_App loads and the Workspace_Store holds a valid Theme, THE Web_App SHALL apply that Theme before first paint of the screen content.
6. FOR ALL Theme values, saving the Theme to the Workspace_Store and then loading it SHALL yield the same Theme (round-trip property).
7. FOR ALL text and background token pairs used for text in either Theme, THE contrast ratio SHALL meet WCAG 2.2 AA (4.5:1 for body text, 3:1 for large or bold text), checked by a unit test over the token table; `--text-3` on `--bg`, `--surface` or `--surface-2` SHALL be used only for large or bold text in either Theme.

### Requirement 13: Distinctive investigation look

**User Story:** As a Kiroween visitor, I want a spooky look that feels like a forensic lab at night rather than a Halloween card, so that the product is memorable and still serious.

#### Acceptance Criteria

1. THE Web_App SHALL load Instrument Serif, Inter and JetBrains Mono as font files served from the Web_App's own origin.
2. THE Web_App SHALL use Instrument Serif for at most 3 kinds of text element per screen, where all Finding_Card titles in the Findings_List count as one kind.
3. THE Finding_Card SHALL present each ghost as an evidence tag: the Case_Number in JetBrains Mono, a hairline border in the `--ghost` token, the Ghost_Glyph and the ghost-class name.
4. THE Run_Controls SHALL present live counters as an instrument readout: labelled values in JetBrains Mono with tabular numerals and no decorative animation.
5. THE Web_App SHALL use the custom Ghost_Glyphs for ghost classes and Lucide icons at 16 or 20 px with a 1.5 stroke for all other icons.
6. THE stylesheets of the Web_App SHALL contain no Banned_Style, verified by a test that scans the built CSS.
7. THE Web_App SHALL contain no skull icon, no dripping or distressed display font, no particle effect, and no audio element.
8. THE Web_App SHALL limit UI transitions to 160 ms or less with an ease-out timing function.
9. WHILE `prefers-reduced-motion: reduce` is set, THE Web_App SHALL render with no transitions and no animations.

### Requirement 14: Empty states and microcopy

**User Story:** As a user who has not loaded anything yet, I want each empty area to tell me what to do next, so that I am never stuck.

#### Acceptance Criteria

1. WHILE the YAML_Editor text is empty, THE Workspace_Screen SHALL show "This house is suspiciously quiet. Load the Hollow House or paste your automations." with a control to load a Sample_Fixture when one exists.
2. WHILE the Spec_Editor text is empty, THE Workspace_Screen SHALL show "No house rules yet. Without them we can only listen for poltergeists (flapping devices). Add a rule →", where "Add a rule →" focuses the Spec_Editor.
3. THE Web_App SHALL contain no Forbidden_Word in any user-visible string, verified by a test over the rendered text of each screen and state.
4. THE Web_App SHALL show at most one joke per screen and no joke inside error-recovery instructions; the error-recovery instructions SHALL be the plain text of the action to take.
5. THE Web_App SHALL show the Home Assistant terms trigger, condition, mode, `for:`, `single` and `restart` verbatim wherever the UI names them.

### Requirement 15: Keyboard and screen-reader access

**User Story:** As a keyboard or screen-reader user, I want to complete the whole shell workflow, so that the tool works for me.

#### Acceptance Criteria

1. THE Web_App SHALL make every action on the Landing_Screen and the Workspace_Screen reachable and operable with the keyboard alone, verified by a keyboard-only Playwright run through: open the Workspace_Screen, load or paste YAML, open the Coverage_Panel, start and cancel a séance (test build), and switch Theme.
2. WHEN an interactive element receives keyboard focus, THE Web_App SHALL show a 2 px focus ring in the `--accent` token.
3. THE Web_App SHALL give every interactive element default, hover, focus-visible, active and disabled styles, and a loading style where the element starts asynchronous work.
4. WHEN the axe scan runs on the Landing_Screen and on the Workspace_Screen in its empty, loaded, running, findings and error states in both Themes, THE scan SHALL report zero critical and zero serious violations.
5. THE Web_App SHALL pair every colour-coded status (severity, ghost class, coverage status) with an icon and a text label.
6. THE Web_App SHALL give every SVG icon and glyph a `<title>` or an `aria-label`, or mark it `aria-hidden` when adjacent text carries the same meaning.
7. WHEN the Sources_Pane drawer or the Coverage_Panel or the Assumptions_Panel opens, THE Web_App SHALL move focus into the opened element, and WHEN the element closes, THE Web_App SHALL return focus to the control that opened it.
8. WHEN the Escape key is pressed while a drawer or panel is open, THE Web_App SHALL close it.

### Requirement 16: Local execution and no network use

**User Story:** As a privacy-conscious user, I want my automations to stay in my browser, so that my home configuration is never sent anywhere.

#### Acceptance Criteria

1. THE Web_App SHALL send no automation YAML, house spec, IR or result data to any server (REQ-SEC1).
2. WHEN the Web_App has finished loading a screen, THE Web_App SHALL make no network request to any origin other than its own origin, verified by a Playwright test that records every request through the shell flow of Requirement 15.1.
3. WHEN the Web_App has finished loading a screen, THE Web_App SHALL make no network request other than for static assets of its own build, verified by the same Playwright test.
4. THE Web_App SHALL run the Parser in the browser, with no server call (REQ-P1).
5. THE built `index.html` SHALL contain no inline script and SHALL declare a Content-Security-Policy that sets `default-src 'self'`, `script-src 'self'`, `connect-src 'self'` and `object-src 'none'`.
6. THE Web_App SHALL render entity IDs, automation IDs, diagnostics, file contents and editor text only as text nodes, and SHALL NOT use `dangerouslySetInnerHTML` or build SVG from user-provided markup, verified by a lint rule or source scan.

### Requirement 17: Optional workspace persistence

**User Story:** As a returning user, I want my last workspace restored, and I want to be able to wipe it, so that I keep my work without leaving data behind.

#### Acceptance Criteria

1. WHEN the YAML_Editor text, the Spec_Editor text or the selected sample changes and the Workspace_Store is writable, THE Web_App SHALL save the workspace to the Workspace_Store after the Parse_Debounce.
2. WHEN the Workspace_Screen opens with no sample requested and the Workspace_Store holds a valid saved workspace, THE Web_App SHALL restore the saved YAML text, spec text and sample name.
3. IF reading or writing the Workspace_Store throws or the saved value is not valid, THEN THE Web_App SHALL continue with an empty workspace or the current workspace and SHALL show no error to the user for a read failure.
4. WHEN "Clear local data" is activated and confirmed, THE Web_App SHALL remove every Workspace_Store key written by the Web_App and reset the editors to empty.
5. FOR ALL workspaces (YAML text up to the Size_Cap, spec text, sample name), saving to the Workspace_Store and then loading SHALL yield an equal workspace (round-trip property, with an in-memory storage double).
6. IF the workspace exceeds the storage quota when saved, THEN THE Web_App SHALL keep the workspace in memory and show an inline notice that the workspace was not saved locally.

## Decisions

The open questions from the first draft are resolved as follows.

1. **Editor.** The YAML_Editor and the Spec_Editor are textareas with a line-number gutter and Gutter_Markers. CodeMirror 6 is not used in M8a, so no lazy editor chunk is fetched after load.
2. **Where the Parser runs in M8a.** The Parser runs on the main thread behind a `ParserService` interface with the Parse_Debounce. M8b moves it into the Web Worker without changes to editor components.
3. **Production behaviour before M8b.** No M8a build is deployed with mock data visible. Mocks exist only in development and test builds. The Production_Build ships with "Hold a séance" disabled and the reason of Requirement 7.11.
4. **Routing.** Hash routing (`#/` and `#/investigate`) so that the static host needs no rewrites. No router dependency.
5. **Layout source.** The layout entry is read-only in M8a. It shows the loaded Sample_Fixture's `layout.json` as text, or "No layout loaded" when none exists.
6. **Fonts.** Instrument Serif, Inter and JetBrains Mono are licensed under the SIL Open Font License 1.1. The woff2 files are self-hosted from the Web_App's build. They come from pinned npm packages (`@fontsource/*`), not hand downloads, and the package versions are recorded in `apps/web/package.json` and the lockfile. Each package ships its OFL licence file, which the build copies next to the font files.

## Clarifications made during design

- **Requirement 12.7 (contrast).** The token table shows that `--text-3` also falls below 4.5:1 in `daylight` (`#7A808A` on `#F7F7F5` is about 3.7:1). `--text-3` is therefore used only for large or bold text in both Themes.
- **Requirement 13.2 (Instrument Serif budget).** Finding_Card titles are set in Instrument Serif (Requirement 9.3). The Findings_List counts as one display element however many cards it holds, so a screen still uses at most 3 kinds of Instrument Serif element.

## Tailwind implementation boundary

The Web_App SHALL use Tailwind CSS 4 through the official Vite plugin. Tailwind utilities SHALL consume the typed token table and CSS variables from the UI design specification; Tailwind SHALL NOT introduce a second palette or permit user data to become a class name. The Web_App SHALL use semantic utilities for layout and component states, with custom CSS limited to synchronized editor gutters, native controls, SVG geometry, and browser behaviours that utilities cannot express clearly. The built-CSS scan SHALL continue to reject gradients, backdrop blur, text shadows, infinite animation and unapproved shadows. This styling choice does not change the M8a/M8b product boundary.
