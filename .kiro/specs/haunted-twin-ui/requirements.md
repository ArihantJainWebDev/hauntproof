# Requirements: haunted-twin-ui

## Introduction

`haunted-twin-ui` is M8b / P0-10. It turns a completed engine investigation into an honest, replayable explanation inside the React + Vite + Tailwind web app. It consumes the M8a service seams and the frozen engine types. It does not redesign the shell, invent findings, or run a second simulation in the browser UI.

M8b starts only after M8a passes its shell, accessibility, CSP, no-network, responsive, and production-mock gates. The real engine runs in a Web Worker. The UI receives typed serializable messages, projects `TraceStep[]` into a synchronized twin/timeline/causal view, and exposes fix/re-verification/export actions only when their services are connected.

Sources: `docs/planning/02_FINAL_PRODUCT_REQUIREMENTS.md`, `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md`, `docs/planning/05_UI_UX_DESIGN_SPECIFICATION.md`, `docs/planning/07_TESTING_AND_VALIDATION_PLAN.md`, `.kiro/steering/frontend-engineering.md`, `.kiro/steering/ui-design.md`, `packages/engine/src/types.ts`, and `.kiro/specs/ui-shell/`.

### Scope boundary

- In scope: worker protocol, investigation integration, SVG floorplan, trace replay, timeline, causal chain, spec-violation highlighting, fix/re-verification drawer, Markdown/YAML/JSON export, URL-fragment share links, and their accessibility/security tests.
- Out of scope: a backend, live Home Assistant writes, live HA import, Jinja evaluation, unsupported HA constructs, user accounts, runtime network requests, audio, decorative animation, and any verdict stronger than the explored bound.
- A finding shown by this feature must come from the worker or a stored, explicitly labelled fixture. Production builds never use the M8a mock investigation service.

## Glossary

- **Worker_Client**: the browser-side adapter that owns a dedicated Web Worker and exposes the `Investigation_Service` interface.
- **Investigation_Run**: one bounded worker execution for an `IR`, house spec, layout, and `Budget`.
- **Replay_State**: `idle | loading | ready | playing | paused | complete | failed`.
- **Selected_Step**: one `TraceStep` index selected by the timeline, causal list, or floorplan event.
- **Twin**: the own-component SVG floorplan and its text equivalent. It visualises the model; it is not the source of truth.
- **Causal_Row**: the textual representation of one trace step, including time, channel, event, effect, and available `cause` data.
- **Fix_Service**: the typed adapter that produces a `FixResult` for a `Finding`; it may be unavailable in a partial build.
- **Share_Payload**: a versioned, size-capped URL-fragment payload containing only the data required to reopen a report, never raw secrets or a network address.

## Requirements

### Requirement 1: Worker boundary and investigation lifecycle

**User story:** As a user, I want the real investigation to run without freezing the page, so that I can cancel it and still inspect the shell.

#### Acceptance criteria

1. WHEN a séance starts, THE Worker_Client SHALL send a versioned, structured-clone-safe `start` message containing the IR, house-spec text or parsed spec input, layout, budget, and a run identifier.
2. WHILE a run is active, THE Worker_Client SHALL forward only typed progress, completion, timeout, failure, and cancellation events to the React state layer.
3. WHEN Cancel is activated, THE Worker_Client SHALL send a cancel message and invalidate the run identifier before accepting later messages from that run.
4. IF a worker message has an unknown version, run identifier, kind, or malformed payload, THEN THE Worker_Client SHALL reject it as a failure without throwing to the UI and SHALL not display a result.
5. WHEN the worker completes, THE Web_App SHALL display the returned `InvestigationResult` exactly as received, including its bound, assumptions, coverage, layout, engine version, and findings.
6. THE Worker_Client SHALL not use `Date.now()`, `Math.random()`, network APIs, DOM values, callbacks, or React objects in the worker protocol.
7. Production builds SHALL use the Worker_Client and SHALL not import the M8a mock investigation module.

### Requirement 2: Trace projection and replay state

**User story:** As a user, I want to replay the shortest ghost story step by step, so that I can see the order of events that broke the house rule.

#### Acceptance criteria

1. WHEN a Finding with a counterexample is selected, THE Web_App SHALL load its `commands`, `trace`, `violation`, `assumptions`, `seed`, `path`, and `locallyMinimal` flag into Replay_State.
2. THE replay SHALL select trace steps by index and SHALL never mutate the engine trace.
3. WHEN the selected step changes from the timeline, causal row, keyboard control, or floorplan event, THE Web_App SHALL update all three views to the same Selected_Step.
4. WHEN Play is activated, THE Web_App SHALL advance only through trace steps in ascending order and SHALL stop at the final step.
5. WHEN Pause, Step forward, Step back, Home, or End is activated, THE Web_App SHALL update the Selected_Step synchronously and SHALL expose the resulting time and event to assistive technology.
6. Replay speed SHALL be derived from simulated time and a documented playback scale. It SHALL not use a decorative timer unrelated to trace time.
7. WHEN `prefers-reduced-motion: reduce` is active, THE Web_App SHALL use discrete step changes with no tweening or transition and SHALL preserve every evidence row.
8. IF the trace is empty or its violation index is outside the trace, THEN THE Web_App SHALL show a typed replay error and SHALL not render a fabricated twin state.

### Requirement 3: SVG twin and layout fidelity

**User story:** As a user, I want to see what changed in the rooms, so that the environment-mediated ghost is understandable at a glance.

#### Acceptance criteria

1. WHEN a valid `Layout` is available, THE Twin SHALL render one labelled room for every area and one text-labelled entity glyph for each supported light, lux sensor, motion sensor, and door in that area.
2. WHEN a `TraceStep` has an effect or lux change, THE Twin SHALL derive the visible entity state and room lux from that step and the preceding trace prefix, not from an independent simulation.
3. WHEN a step contains `lux`, THE Twin SHALL display the old and new lux values and SHALL use the `--env-lux` channel with a text label; colour alone SHALL not encode the change.
4. WHEN a step contains `cause`, THE Twin SHALL identify the involved automation and SHALL make the same automation available in the causal row.
5. THE Twin SHALL render SVG only from application-owned components and fixed geometry. User YAML, entity IDs, aliases, and layout names SHALL be text nodes or escaped text, never SVG markup, attributes that execute code, or CSS class names.
6. Every room and interactive entity SHALL have an accessible name. The textual causal list SHALL contain all event/effect/why information shown by the Twin.
7. The Twin SHALL not use gradients, filters, particles, audio, unbounded animation, or a fake loading pulse. Active edges, lux changes, sensor reports, and cycle counts SHALL correspond to trace data.
8. IF no layout exists, THE Web_App SHALL show a labelled layout-unavailable state and SHALL keep the causal list and timeline usable.

### Requirement 4: Timeline and causal explanation

**User story:** As a user, I want the timeline and explanation to answer why each automation ran, so that I can distinguish a trigger from a consequence.

#### Acceptance criteria

1. THE Timeline SHALL expose one event marker per `TraceStep`, in trace order, with channel text and simulated time.
2. THE Timeline SHALL implement a keyboard-operable `role="slider"` or equivalent composite interaction with Home, End, ArrowLeft, ArrowRight, an accessible name, and `aria-valuetext` containing the selected time and event.
3. THE Causal_List SHALL render one list item per `TraceStep` with time, channel, event, effect, and a why section when `cause` exists.
4. A why section SHALL show the automation ID, trigger description, each condition description and pass/fail result, run outcome, and the causing step when present.
5. WHEN the selected step is the first violating step, THE Causal_List SHALL mark the violated EARS sentence and the monitor source without claiming that the whole house is proven unsafe or safe.
6. WHEN `locallyMinimal` is true, THE Web_App SHALL show the badge “Minimal: removing any step makes this ghost disappear.” WHEN it is absent or false, THE badge SHALL not be shown.
7. The finding detail drawer SHALL return focus to its opener on close and SHALL support Escape without losing the selected step.

### Requirement 5: Fix and bounded re-verification

**User story:** As a user, I want to inspect and test a deterministic fix, so that I know exactly what changed and what the bounded result means.

#### Acceptance criteria

1. WHEN a Finding has a connected Fix_Service, THE Fix drawer SHALL list only templates supported by the returned `FixResult` and SHALL show the YAML diff with source line numbers.
2. Each fix card SHALL show “Why this might work” and “What it assumes” from `rationale` and `assumes`, including modelled environment parameters when present.
3. WHEN Apply or Re-run is activated, THE Web_App SHALL show an explicit pending state and SHALL not reuse a stale result from another finding, IR, spec, or budget.
4. THE Fix drawer SHALL show both the stored counterexample replay outcome and the fresh bounded outcome.
5. A `no_violation_in_bound` outcome SHALL be worded with its explored sequences, maximum commands, seeds, and assumptions. It SHALL not use “safe”, “guaranteed”, or “proved”.
6. A `ghost_persists` outcome SHALL show the returned counterexample and SHALL not be treated as fixed because its period increased.
7. A `new_ghost_introduced` outcome SHALL show the new finding and SHALL use the ghost status signal plus text.
8. The `for_stabilisation` template SHALL never be reported as fixed for the lux-loop property solely because a finite observation window contains fewer flips.
9. If Fix_Service is unavailable, the drawer SHALL say fixes are unavailable in this build and SHALL not render a disabled control that looks like a completed feature.

### Requirement 6: Export and share links

**User story:** As a user, I want to take the evidence out of the app, so that I can review or share the result without uploading my house.

#### Acceptance criteria

1. THE Web_App SHALL export Markdown containing the finding, causal steps, commands, seed/path, coverage, explored bound, assumptions, engine version, and explicit limitations.
2. THE Web_App SHALL export the patched YAML only after a FixResult exists and SHALL preserve it as text without evaluating it.
3. THE Web_App SHALL export JSON that contains a versioned, schema-checked investigation report and SHALL reject non-serializable or incomplete data before download.
4. THE Web_App SHALL create share links using only the URL fragment. It SHALL not call a server or transmit the YAML, spec, layout, findings, or results.
5. THE Share_Payload SHALL have a documented maximum encoded size. When the limit would be exceeded, THE Web_App SHALL explain that the link is too large and SHALL offer the file exports instead.
6. Imported share data SHALL be validated, bounded, and treated as untrusted data. Invalid or oversized payloads SHALL show an actionable error and SHALL not replace the current workspace.
7. Export filenames SHALL use a fixed safe basename and SHALL not include raw aliases, entity IDs, YAML, spec text, or URL query injection.

### Requirement 7: Responsive and accessibility completion

**User story:** As a user using a small screen, keyboard, or screen reader, I want the same investigation evidence without a fragile visual-only workflow.

#### Acceptance criteria

1. At widths ≥1280 px, THE Web_App SHALL show the three-pane workspace and docked timeline; at 900–1279 px, sources SHALL remain a labelled drawer; below 900 px, Twin, Findings, and Sources SHALL be keyboard-operable tabs with the timeline docked.
2. At 375, 900, 1280, and 1920 px, THE document SHALL have no horizontal overflow.
3. Every replay, drawer, tab, timeline, fix, export, and share action SHALL be reachable and operable with keyboard only.
4. axe SHALL report zero critical and serious violations in landing, workspace, finding, replay, fix, export, timeout, failure, and no-layout states in both themes.
5. Focus SHALL be visible with the theme accent and SHALL return to the invoking control after a drawer or dialog closes.
6. Screen readers SHALL receive event/effect/why content from text, not only SVG titles or colour.
7. Reduced motion SHALL disable transitions and animations while keeping selected-step changes and status updates perceivable.

### Requirement 8: Security, honesty, and performance evidence

**User story:** As a judge, I want the impressive parts to be real and inspectable, so that the product cannot accidentally imply more than it does.

#### Acceptance criteria

1. THE production build SHALL make no network request after load and SHALL pass a CSP with `connect-src 'self'` and no inline executable script.
2. THE production build SHALL contain no mock marker, mock scenario data, M8a unavailable placeholder in a connected build, or development scenario selector.
3. The app SHALL not use `innerHTML`, `dangerouslySetInnerHTML`, `eval`, `new Function`, remote font URLs, or user-controlled SVG markup.
4. The worker SHALL be terminated on app teardown and SHALL reject stale messages after cancellation or a new run.
5. Performance claims SHALL be recorded only from a reproducible benchmark command. Until measured, the UI and docs SHALL describe the budget as a target, not a result.
6. Every bug found in worker, replay, timeline, twin, fix, export, or share handling SHALL add a regression test, property, or bugfix spec before the task is closed.
