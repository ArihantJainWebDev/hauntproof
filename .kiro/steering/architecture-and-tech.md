---
inclusion: always
---

# Architecture and tech

Source: docs/planning/03, 04 (P0-01), 08 (M0).

## Package layout

pnpm workspace (from 08 M0):

- `packages/engine`: `@hauntproof/engine`
- `apps/web`: React + Vite + Tailwind CSS + SVG web app
- `validation`: HA agreement harness (dev-time only, not shipped)
- `bench`: AI-reviewer benchmark scripts (P1, separate from the product)

Shared types are frozen at the end of M0: `IR`, `TraceStep`, `Finding`, `Counterexample`, `FixResult`.

## Engine rules

- **Engine = pure TypeScript. No DOM, no network, no `Date.now()`, no `Math.random()`.** All nondeterminism comes from the seeded command stream.
- Zod at boundaries (schema errors carry a path).
- The parser never throws to the UI. It returns `Diagnostics[]`.
- The engine runs in a Web Worker in the app.
- Event-jump clock: time advances to the next queued event, so long `for:` and `delay` values cost nothing.
- Same config + spec + seed + budget must give identical traces and findings (REQ-S1).

## Pipeline

YAML → ① Parser (IR) → ② Temporal simulator ⇄ ③ Environment model → monitors (⑤ EARS) ← ④ Explorer → counterexample → ⑥ fix templates → re-verify. Twin/timeline/report in the UI.

## Stack

`yaml` (eemeli, `parseDocument` + `LineCounter`), `zod`, `fast-check` (`fc.commands` + `fc.modelRun`), React, Vite, Tailwind CSS 4 through the official Vite plugin, Lucide React, Base UI (`@base-ui/react`: dialogs, drawers, tabs, select, toggle group, tooltip; inside `CSPProvider disableStyleElements`), Sonner (toasts; its injected stylesheet is stripped at build and shipped as `src/styles/toast.css`), cmdk (⌘K menu, inside a Base UI dialog, lazy-loaded), motion (short enter transitions, `MotionConfig reducedMotion="user"`), clsx, self-hosted Fontsource fonts, CodeMirror 6 (lazy-loaded after the P0-Lite textarea editor), `comlink`, Vitest, Testing Library and Playwright. Minimal dependency set, versions pinned, lockfile committed, `pnpm audit` in CI. Tailwind utilities are mapped to the design tokens; component-specific CSS is allowed only for editor gutters, SVG geometry, and browser APIs that utilities cannot express.

## Parser

- Normalises `trigger`/`triggers`, `platform`/`trigger`, `service`/`action`, `condition`/`conditions`, `action`/`actions`. Legacy and modern forms of the same automation must give identical IR.
- Input shapes: top-level list, single automation mapping, `automation:` key with a list.
- Custom tags `!secret`, `!include`, `!include_dir_*`, `!input`, `!env_var` resolve to a `Stub` value plus a diagnostic. Nothing is read from disk or environment.
- Unsupported constructs become `Opaque` nodes. Opaque trigger/condition = non-deterministic choice (over-approximation). Opaque action = no-op plus warning. Both appear in the coverage panel with reason and line.

## Supported subset (P0)

| Area | Supported |
|---|---|
| Triggers | `state` (entity_id list, from, to, for); `numeric_state` (entity_id, above, below, for) |
| Conditions | `state`, `numeric_state`, `and`, `or`, `not` (`time` is P1) |
| Actions | `light.turn_on/off/toggle`, `switch.*`, `input_boolean.*`, `lock.lock/unlock`, `delay` (fixed). `choose`/`if` are P1. |
| Modes | `single`, `restart`. `queued`/`parallel` are parsed and flagged "approximated as single". |

## Simulator state

`Map<entityId, {state, attributes, lastChanged}>`, a virtual clock `t` in ms, and a priority queue of `(time, seq, event)`. Events: `StateChanged`, `TimerFired`, `SensorReport`, `EnvCommand`.

## Ordering assumption A-ORD

HA documents no ordering for cascades. Our assumption:

- Each action's state change is applied immediately.
- Its `StateChanged` event is enqueued FIFO at the current instant.
- Triggered runs start in queue order.

Two separate assumptions, not part of A-ORD:

- **A-ORD-2:** a run executes inline (synchronously) up to its first non-zero `delay`.
- **A-ORD-3:** when one event matches several triggers, runs start in IR order (automation index, then trigger index).

S1–S3 test end-to-end timing that depends on A-ORD, not A-ORD itself (same-instant order is not observable at the ±1 s real-HA tolerance). Any mismatch is reported, not hidden.

## Termination bounds

- Cascade bound: 1,000 events at the same virtual instant, counted across commands, reset when the clock advances. Reported as a `RunawayLoop` ghost.
- Horizon bound: 24 simulated hours per run.

## Environment model

- Per area: `lux = ambientLux(area, envState) + Σ_{lights on in area} contribution(light) × brightnessFraction`.
- Defaults: contribution 350 lx for a "living-room ceiling light" (configurable in `layout.json`); `reportInterval` 2 s; `deadband` 5 lx.
- Ambient levels from `SetAmbient`: dark 5, dusk 80, day 600.
- Temperature is P1: `dT/dt = k·(T_out − T) + heater·h − window·w`, fixed-step Euler, deterministic.
- All parameters are shown in the Assumptions drawer and included in exported reports.

## Explorer

- Commands (environment only; automations are never commanded): `Motion`, `Presence`, `Door`, `SetAmbient`, `ManualToggle`, `Advance(Δ)` with Δ ∈ {1 s, 5 s, 30 s, 2 min, 10 min, "to next timer"}.
- Budget defaults: `numRuns = 300`, `maxCommands = 20`, timeout 8 s, then report the explored bound.
- After every command the simulator runs to quiescence (bounded), then monitors evaluate.
- Failing runs shrink via fast-check and are replayable via `{seed, path}`. A local-minimality check removes each command in turn and re-runs.
- Output: `{seed, path, commands[], trace[], violation}`.

## EARS house-spec engine

Hand-written tokenizer + recursive-descent parser for 3 patterns. No LLM, no external grammar tool. Monitor IR: `Stability` (entity, maxFlips, window), `Invariant` (guard, forbidden, tolerance), `Response` (trigger, required, within). Monitors are online and return the first violating index. Validate that entities exist in the IR or layout, states are valid for the domain, durations are positive.

## Fix templates

| Template | Change |
|---|---|
| Restart mode | `mode: restart` |
| Hysteresis band | Set `above` to `ambient_max_expected + own_light_contribution + margin` (computed from the environment model) |
| `for:` stabilisation | Add `for:` (often only slows a loop) |

Re-verification: replay the stored counterexample on the patched IR, run fresh seeds with the same budget, compare, then report "No violation in N sequences ≤ K events, under assumptions {…}", "Ghost persists", or "New ghost introduced". Fix checks must use window-independent properties. The `for:`-only lux fix must never be reported as fixed.

## Frankenstein parts (all load-bearing)

① HA automation DSL, ② temporal simulator, ③ physical-environment model, ④ property-based exploration with shrinking, ⑤ EARS house spec, ⑥ haunted digital-twin replay. The environment model has an automated counterfactual test: the lux-loop ghost is found with it and not found without it.

## Runtime

Fully client-side. No backend, no MCP, no network calls at runtime. Static deploy.

## Frontend architecture

The browser product is a static React + Vite application in `apps/web`. It has no backend, accounts, runtime MCP connection, analytics, or external font/script origin.

- `src/app` owns routing, providers, error boundaries, and global state composition.
- `src/features` owns user-visible workflows: landing, source ingestion, investigation, replay, findings, fixes, verification, and export.
- `src/components` contains reusable presentational primitives. Components receive typed data and callbacks; they do not import engine implementations directly.
- `src/services` contains the parser, house-spec, investigation-worker, fix, export, and share-link adapters. Each adapter has an interface and a production implementation or an explicit unavailable state.
- `src/worker` is the only browser boundary that starts the engine worker. Messages are discriminated unions, versioned, serializable, cancellable, and contain no functions or DOM values.
- `src/state` owns reducers and URL/local-storage persistence. Persistence is optional and never required to investigate.
- `src/styles` owns Tailwind entry CSS, theme variables, font-face imports, and the small allow-listed CSS surface. Tailwind's generated utilities are not a reason to bypass the token system.

Tailwind is a rendering tool, not a design source of truth. The token table in `src/theme/tokens.ts` and the matching CSS variables define colour, type, spacing, radius, and motion. Use semantic utilities such as `bg-bg`, `text-text`, `border-border`, `text-ghost`, and `font-mono`; do not use arbitrary colour literals in JSX. Keep the `seance` and `daylight` themes on the root `data-theme` attribute so the same component tree renders both modes.

M8a may use a textarea with a synchronized line-number gutter. M8b may lazy-load CodeMirror only after the shell is stable. The rest of the UI must not depend on a particular editor implementation.

The engine package re-exports frozen UI-facing types from its public entry point. The web package consumes those types through `@hauntproof/engine`, never through a relative import into `packages/engine/src`.
