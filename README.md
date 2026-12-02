<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.svg">
  <img alt="Hauntproof: find the ghosts that live between your automations." src="docs/assets/banner-dark.svg" width="100%">
</picture>

<br>

[![Deploy](https://github.com/Dhruv-Mishra-dm/hauntproof/actions/workflows/deploy.yml/badge.svg)](https://github.com/Dhruv-Mishra-dm/hauntproof/actions/workflows/deploy.yml)
[![CI](https://github.com/Dhruv-Mishra-dm/hauntproof/actions/workflows/ci.yml/badge.svg)](https://github.com/Dhruv-Mishra-dm/hauntproof/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-5EEAD4?labelColor=0B0D10)](LICENSE)
[![Runs in your browser](https://img.shields.io/badge/runs%20in-your%20browser-5EEAD4?labelColor=0B0D10)](https://dhruv-mishra-dm.github.io/hauntproof/)
[![Built with Kiro](https://img.shields.io/badge/built%20with-Kiro-A78BFA?labelColor=0B0D10)](.kiro)

**[Try it live](https://dhruv-mishra-dm.github.io/hauntproof/)** · [Watch the demo](docs/demo/) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Limits](#limits-and-assumptions) · [Journal](docs/KIRO_JOURNAL.md)

<br>

<a href="docs/demo/hauntproof-demo.mp4"><img alt="Hauntproof demo video, 2:18. Click to play." src="docs/assets/demo-poster.jpg" width="100%"></a>

<sub><b><a href="docs/demo/hauntproof-demo.mp4">▶ Watch the 2:18 demo</a></b> · <a href="docs/demo/">chapters and how it was made</a> · real recording at seed 42, synthetic narration</sub>

</div>

---

Every Home Assistant automation can look fine on its own and still fight another one through the room. *"If it's dark, turn the light on"* and *"if it's bright, turn it off"* never mention each other. The light makes the room bright, the second rule switches it off, the room goes dark, and the first rule switches it on again. No line of YAML connects them.

**Hauntproof** reads your `automations.yaml` and a few house rules written in EARS. It plays out many possible evenings on Home Assistant's timing rules and a model of how lights change each room's lux. When rules fight, it returns the **shortest replayable story** in which they break a house rule, and it explains every step. Everything runs in your browser and nothing is uploaded. No language model is involved anywhere.

<img alt="The Hauntproof landing page: the headline on the left, a recorded lux-loop counterexample replaying on the living-room floorplan on the right." src="docs/assets/landing.png" width="100%">

## What it finds

On the bundled **Hollow House** (seed 42, the default budget of 300 sequences of up to 20 events), the engine finds both ghosts planted in it. The figures come from `packages/engine/test/explore/mwp6.test.ts` and are Hauntproof output, not Home Assistant results.

| Ghost | What happens | Shortest story | Locally minimal |
|---|---|---|---|
| **Poltergeist** on `light.living_room` | `dark-motion-light` and `bright-light-off` take turns through the room's lux. The 11th flip in a minute breaks the rule "flip no more than 10 times in 1 minute" at step 49. | `SetAmbient(living_room, dark)` → `Motion(living_room, on)` → `Advance(10 min)` | ✅ |
| **Phantom** on `light.hallway` | A `single`-mode motion light ignores new motion during its `delay`, then turns off while someone is still in the hall. | `Motion(hallway, on)` → `Advance(2 min)` | ✅ |

The **Quiet House** gives no ghosts in the same 300 sequences. With **Room physics** switched off, the lux loop disappears and only the phantom remains. The ghost really does live in the room, not in the YAML.

## See it work

<table>
  <tr>
    <td width="50%"><img alt="Workspace after a séance: sources on the left, the haunted floorplan in the middle, findings on the right, timeline below." src="docs/assets/workspace.png"></td>
    <td width="50%"><img alt="Replay drawer at the first violation: the living-room light on, lux 5 → 355, flips 11 / max 10, with the causal explanation below." src="docs/assets/replay.png"></td>
  </tr>
  <tr>
    <td><b>The workspace.</b> Paste automations, write house rules, hold a séance. Unsupported constructs are marked in the editor gutter and listed in the coverage panel.</td>
    <td><b>The replay.</b> Every step is explained with the trigger that fired, the condition values it checked, the room's modelled lux and the rule's own flip count. Playback stops at the violation.</td>
  </tr>
  <tr>
    <td><img alt="The command menu open over the workspace, listing séance, ghost replay and house commands." src="docs/assets/command-menu.png"></td>
    <td align="center"><img alt="Run controls in Daylight with Room physics switched off: one ghost, a phantom." src="docs/assets/room-physics-off.png" width="62%"></td>
  </tr>
  <tr>
    <td><b>⌘K / Ctrl+K.</b> Hold a séance, replay any ghost, load a house, download a report, switch theme.</td>
    <td><b>Room physics off.</b> The counterfactual in one switch: without the environment model, the lux loop cannot happen.</td>
  </tr>
</table>

## How it works

Six parts that were never meant to meet, stitched together:

```mermaid
flowchart LR
  P["① Parser<br/>YAML → model"] -- IR --> S["② Simulator<br/>virtual clock · modes · for:"]
  S -- lights --> E["③ Environment<br/>lux = ambient + lights"]
  E -. lux .-> S
  X["④ Explorer<br/>seeded · shrinking"] -- commands --> E
  S -- trace --> M["⑤ Monitors<br/>EARS house rules"]
  M -. verdict .-> X
  M -- shortest story --> R["⑥ Replay<br/>floorplan · causes"]
```

1. **Read.** The parser accepts legacy and modern spellings (`trigger`/`triggers`, `service`/`action`). Unsupported triggers, conditions and actions, and most trigger and condition keys it does not model, become explicit *unknowns* listed in the coverage panel. Some keys are ignored instead; the known cases are listed under **Ignored keys** in Limits and assumptions.
2. **Simulate.** An event-jump clock plays Home Assistant timing: `single` and `restart` modes, `for:` windows, fixed delays, `numeric_state` arming.
3. **Model the room.** Each room's lux is ambient light plus the lights that are on; sensors report it after a delay.
4. **Explore.** fast-check tries seeded sequences of motion, daylight, doors and time, then shrinks a failure until removing any step makes it disappear.
5. **Check.** House rules in three EARS patterns become monitors that run after every event.
6. **Replay.** The shortest story plays back on a floorplan, with the engine's explanation of every step.

### House rules

```text
THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute
WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds
WHEN person.alex IS not_home AND person.sam IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes
```

| Ghost | Caught by |
|---|---|
| 🔁 **Poltergeist** | `FLIP MORE THAN` rules: a device flapping |
| 🚪 **Phantom** | `WHILE` rules: a forbidden state held while a guard is true |
| ⏱️ **Unmet response** | `WHEN … WITHIN` rules: a required response that never arrives |
| ♾️ **Runaway** | Built in: more than 1,000 events at one simulated instant |

## Quick start

Requires Node 22+ and pnpm 10.

```sh
pnpm install
pnpm -F @hauntproof/web dev     # http://localhost:5173
pnpm verify                     # typecheck, then engine and web tests
pnpm -F @hauntproof/web e2e     # Playwright: keyboard, axe, viewports, CSP, no network
```

<details>
<summary><b>More commands</b></summary>

```sh
pnpm -F @hauntproof/web build                                 # static site in apps/web/dist
HP_BASE=/hauntproof/ pnpm -F @hauntproof/web build            # build for a sub-path, as GitHub Pages serves it
HP_DEPLOY_URL=https://…/ pnpm -F @hauntproof/web e2e          # production suite against a deployed copy
HP_BROWSERS=chromium,firefox,webkit pnpm -F @hauntproof/web e2e
pnpm -F @hauntproof/web bench:perf                            # 5-run séance benchmark, median as JSON
```

</details>

```text
packages/engine   @hauntproof/engine: parser, simulator, environment, explorer, EARS monitors, annotations
apps/web          React + Vite + Tailwind app; the engine runs in a Web Worker
fixtures          sample houses, golden traces and annotations
validation        Home Assistant agreement harness (dev only)
bench             AI-reviewer benchmark (dev only)
```

## Limits and assumptions

**What "no ghosts found" means.** The search is bounded: by default 300 sequences of up to 20 environment commands, an 8 s timeout, and 24 simulated hours per sequence. "No ghosts found in 300 sequences of ≤20 events" describes that bound. It does not prove the house behaves.

<details>
<summary><b>Supported subset</b></summary>

| Area | Modelled |
|---|---|
| Triggers | `state` (entity list, `from`, `to`, `for`), `numeric_state` (`above`, `below`, `for`) |
| Conditions | `state`, `numeric_state`, `and`, `or`, `not` |
| Actions | `light.turn_on/off/toggle`, `switch.*`, `input_boolean.*`, `lock.lock/unlock`, fixed `delay` |
| Modes | `single`, `restart`. `queued` and `parallel` are approximated as `single` and flagged. |
| Environment | Lux only. Temperature is not modelled. |
| House spec | The three EARS patterns above. `IF … THEN` and `WHERE` are not supported. |

**Not supported:** templates and Jinja, `choose`/`if`, `time` conditions, sun and time triggers, blueprint `!input` resolution, and the contents of `!include` and `!secret`. Unsupported triggers and conditions become unknowns and both outcomes are explored. Unsupported actions become no-ops. Every one is listed in the coverage panel with its line number. Keys listed under **Ignored keys** are not unknowns and are not listed there.

</details>

<details>
<summary><b>Assumptions</b> (the app's Assumptions drawer and the exported Markdown report show the A-ORD ordering and the environment values)</summary>

- **Cascade ordering (A-ORD).** Home Assistant documents no ordering for cascades. Each action's state change applies immediately and its event is queued first-in first-out at the current instant. A run executes synchronously up to its first non-zero `delay`. Runs triggered by one event start in automation order.
- **Runaway.** Runaway findings depend on assumption A-ORD-2 (a run executes inline up to its first non-zero `delay`): automations that trigger each other with no non-zero `delay` all run at one simulated instant until the cascade bound is reached, and the report lists them in the modelled start order; Home Assistant documents no such order, and the cascade bound is a Hauntproof limit, not a Home Assistant behaviour.
- **`not` conditions.** A `not` condition over a `numeric_state` condition whose entity has a non-numeric state (for example `on`) differs from Home Assistant: Hauntproof counts the inner condition as false, so the `not` passes, while Home Assistant reports an error and the automation's conditions fail.
- **Attributes.** Attributes are not modelled, which differs from Home Assistant: a `state` trigger with neither `from` nor `to` never fires on an attribute-only change, and a trigger or condition with `attribute:` is treated as an unknown and listed in the coverage panel.
- **Trigger `variables:`.** A trigger's `variables:` key is accepted and ignored. Hauntproof assumes it does not change which state changes fire the trigger; this is inferred from Home Assistant source and not tested against Home Assistant. A `variables` template that fails to render may stop the run in Home Assistant, but not in Hauntproof.
- **Configs Home Assistant rejects.** Home Assistant's config validation rejects these configurations, but Hauntproof accepts and analyses them: a trigger with both `trigger:` and `platform:` (Hauntproof warns and uses `trigger:`), a `state` trigger whose `from` or `to` holds a number (Hauntproof reads it as a string), and a `numeric_state` trigger with neither `above` nor `below`, or with `above` greater than `below`; a `state` condition whose `state` value holds a number or a boolean (Hauntproof reads it as a string); and an action with both `action:` and `service:` (Hauntproof warns and uses `action:`).
- **Input entities in `state` conditions.** A `state` condition whose `state` value names an `input_select`, `input_text`, `input_number`, `input_boolean` or `input_datetime` entity is compared with that text as a literal string. Home Assistant compares it with that entity's current state, so the condition can pass or fail differently.
- **`enabled`.** A trigger, condition or action with `enabled: false`, or with an `enabled` value that is neither true nor false (for example a template), is treated as an unknown and listed in the coverage panel. Such a trigger may fire at any point in a run and such a condition may pass or fail, although Home Assistant never fires a disabled trigger and skips a disabled condition. Such an action is never run, although Home Assistant renders a templated `enabled` each time the step runs and may run the action, so a ghost that needs that action can be missed. A condition used as a step inside `actions:` is always an unknown no-op, whatever its `enabled` value, including a template: the steps after it always run in Hauntproof, while Home Assistant stops the run when the condition fails, or, with a templated `enabled`, when the template renders true and the condition then fails. So Hauntproof can report a ghost that Home Assistant would not show, and can miss a ghost that needs the run to stop at that step.
- **Ignored keys.** Keys on `state` and `numeric_state` triggers and on `state`, `numeric_state`, `and`, `or` and `not` conditions are modelled, accepted as having no effect, or turned into an unknown, except `match` on a `state` condition. Actions and automations are not checked key by key. The keys below are ignored and get no coverage entry. They are the known cases found by reading the parser, not a complete list of Home Assistant keys.
  - `match` on a `state` condition. With `match: any`, Home Assistant passes the condition when one listed entity matches; Hauntproof requires every listed entity to match. Other `match` values, which Home Assistant rejects, are ignored too.
  - On a service action: `data` keys other than `entity_id`, `area_id` and `device_id` (for example `brightness: 0`, which turns a light off in Home Assistant); `data` or `target` given as a template; `data_template`, including an `entity_id` inside it; the `target` keys `floor_id`, `label_id` and `exclude`; and `service_template` next to `action` or `service`.
  - Any other key on a service or `delay` action, including a second action type such as `delay` next to `action`. Home Assistant rejects these configs.
  - On an automation: `initial_state: false` (the automation starts turned off in Home Assistant, but runs in Hauntproof) and any key Home Assistant does not accept.
  - Accepted and ignored on the assumption, inferred from Home Assistant source and not tested, that they have no effect in the supported subset: `response_variable`, `continue_on_error`, `alias` and `note` on actions; `description`, `trace`, `max`, `max_exceeded`, `variables` and `trigger_variables` on automations; and `variables` on triggers (see **Trigger `variables:`**).
- **Default states.** Hauntproof assumes every entity an automation names exists, starting in a default state for its domain (assumption R-26). In Home Assistant, a condition on an entity that does not exist reports an error.
- **Environment.** Room lux = ambient + each light that is on, at full brightness. Defaults: 350 lx per living-room light, sensor report interval 2 s, deadband 5 lx, ambient dark 5 / dusk 80 / day 600 lx. These are modelled values, not measurements. The modelled lux sensor reports one report interval after the last lux change, and a further change before the report restarts that wait with the latest value; this is an assumption, not a measured sensor behaviour.
- **Built-in oscillation monitor:** more than 4 automation flips in 60 s.
- **House rules.** FLIP rules count only automation-caused flips. `WHILE` rules count a forbidden state only when an automation entered it. `ABOVE`/`BELOW` match finite numbers only, which differs from Home Assistant's `numeric_state`.
- **`for: 0`.** A trigger with `for: 0` behaves like a trigger without `for:`, but the `for:` stabilisation fix treats it as already having `for:` and does not patch it.
- **Unvalidated product assumptions:** that users will write EARS house specs, that these misconfigurations are common, and that installers would use the tool.

</details>

## Validation status

| Check | Status |
|---|---|
| Engine and web unit and property tests | Run in CI on every push (`pnpm verify`, Ubuntu and Windows) |
| Playwright on the production build | Run in CI; after each deploy the production suite runs against the live URL in Chromium, Firefox and WebKit |
| Security | `pnpm audit` and a full-history secret scan (gitleaks) in CI. The site ships a strict CSP (no inline scripts, no inline style sheets, no eval, `connect-src 'self'`), and after load it requests only its own script files: the engine worker, the command menu and the hero's recorded trace. |
| Agreement with a real Home Assistant (`validation/`) | Agrees with real Home Assistant on the 4 scenarios we tested (S1, S2-single, S2-restart, S3): HA 2026.11.3 in Docker on a pinned image digest, 3 runs each, every change matched within ±1 s. S1 run 1 failed before a readiness fix and is kept as a failed record. See [validation/REPORT.md](validation/REPORT.md). |
| Fix templates and bounded re-verification | Connected. The Fix tab proposes the four templates, says why a template does not apply, and re-verifies each one that does: the stored counterexample replayed on the patch, then 4 seeds × `numRuns` fresh sequences (1,200 with the default budget). On the Hollow House (seed 42) the `for:`-only lux fix is reported as "Ghost persists" and hysteresis as "No violation in bound"; restart mode on the hallway ghost persists and "turn off when motion clears" gives no violation in bound. Engine acceptance tests and the production e2e check all four. |
| AI-reviewer benchmark (`bench/`, P1) | Not run. No benchmark result is claimed. |
| Performance (`bench:perf`, 5 runs, median) | Hollow House séance, default budget, click to completed result: median 282 ms on the local production build and 432 ms on the deployed site (each run in a fresh browser context, so it includes loading the worker). Measured on 2 Dec 2026 at commit `629b8bd`, Google Chrome 158, Intel Core i5-11300H (8 threads), 7 GiB RAM, Linux. Raw runs in [`docs/perf/`](docs/perf/). |

## Related work

- **SHACR** ([arXiv 2606.22312](https://arxiv.org/abs/2606.22312), preprint, 2026) detects smart-home rule conflicts with an LLM and a knowledge graph. In its own tables, recall on environment-mediated conflicts is 0.52, and a YAML-only LLM baseline scores F1 0.59–0.72. The paper has internal inconsistencies, so treat these numbers with care.
- **IotSan** ([Nguyen et al., CoNEXT 2018](https://arxiv.org/abs/1810.09551)) model-checks SmartThings apps for interaction-level safety violations. Hauntproof applies a similar idea to Home Assistant YAML with property-based exploration and adds an environment channel.
- **[Automation Test Kit](https://github.com/N4S4/homeassistant-automation-testkit)** tests single automations, **[Spook](https://github.com/frenck/spook)** reports configuration problems inside a running Home Assistant, and Home Assistant's [automation testing docs](https://www.home-assistant.io/docs/automation/testing/) cover traces of one automation. Hauntproof runs offline and looks at how several automations interact over time.

## Built with Kiro

The specs, steering rules and hooks used to build Hauntproof live in [`.kiro/`](.kiro). Each feature went through requirements, design and tasks in [`.kiro/specs`](.kiro/specs). The [engineering journal](docs/KIRO_JOURNAL.md) records what was built in each session, what was tested and which bugs were found.

<details>
<summary><b>Third-party code</b></summary>

Runtime: [`yaml`](https://github.com/eemeli/yaml), [`zod`](https://github.com/colinhacks/zod), [`fast-check`](https://github.com/dubzzz/fast-check), React, [Base UI](https://base-ui.com), [Sonner](https://sonner.emilkowal.ski), [cmdk](https://cmdk.paco.me), [Motion](https://motion.dev), [clsx](https://github.com/lukeed/clsx), [Lucide](https://lucide.dev) icons, and the Inter, Instrument Serif and JetBrains Mono fonts via Fontsource (SIL Open Font License; the licence files ship in the build under `licenses/`). Development: Vite, Tailwind CSS, TypeScript, Vitest, Testing Library, Playwright and axe-core. Exact versions are pinned in the `package.json` files and `pnpm-lock.yaml`.

</details>

<div align="center">
<br>
<img alt="" src="docs/assets/logo.svg" width="40">
<br>
<sub><a href="LICENSE">MIT licensed</a> · Made for Kiroween 2026 · <i>Traces tell you what happened. Hauntproof finds what can happen.</i></sub>
</div>
