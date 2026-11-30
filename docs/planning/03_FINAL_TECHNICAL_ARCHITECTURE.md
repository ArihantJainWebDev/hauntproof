# 03 — Final Technical Architecture

## 1. System diagram

```mermaid
flowchart LR
  subgraph INPUT["Inputs (stay in the browser)"]
    Y["automations.yaml"]
    S["house.spec (EARS)"]
    L["layout.json<br/>rooms ↔ entities"]
  end

  subgraph ENGINE["@hauntproof/engine — pure TypeScript, no DOM, no network"]
    direction TB
    P["① Parser<br/>yaml + LineCounter → IR<br/>legacy & modern syntax<br/>opaque nodes + diagnostics"]
    H["⑤ EARS house-spec parser<br/>3 patterns → Monitor IR"]
    SIM["② Temporal simulator<br/>event queue · virtual clock<br/>triggers · conditions · actions<br/>modes single/restart · delay<br/>cascade bound"]
    ENV["③ Environment model<br/>lux per area = ambient + Σ lights<br/>sensor report interval & deadband"]
    MON["Monitors<br/>EARS properties + oscillation"]
    EXP["④ Explorer<br/>fast-check commands/modelRun<br/>seed · budget · shrinking"]
    CX["Counterexample<br/>shrunk trace + causal links"]
    FIX["⑥ Fix templates<br/>restart-mode · hysteresis · for:"]
  end

  subgraph UI["Web app (React + SVG)"]
    TW["⑥ Haunted twin<br/>floorplan + glyphs"]
    TL["Timeline + causal chain"]
    RPT["Report · coverage · bounds · export"]
  end

  Y --> P --> SIM
  S --> H --> MON
  L --> TW
  EXP -->|env commands| SIM
  SIM -->|actuator states| ENV
  ENV -->|sensor updates (events)| SIM
  SIM -->|state timeline| MON
  MON -->|violation| EXP
  EXP --> CX --> TL
  CX --> FIX -->|patched IR| SIM
  FIX -. re-verify .-> EXP
  TL <--> TW
  CX --> RPT

  subgraph VALID["Validation (dev-time, not shipped)"]
    HA[("Real Home Assistant<br/>Docker, input_* helpers +<br/>template lux sensor")]
    DRV["Scenario driver<br/>WebSocket state capture"]
    CMP["Agreement report"]
  end
  P -. same scenario YAML .-> HA
  DRV --> HA --> CMP
  SIM -. same scenario .-> CMP
```

## 2. Frankenstein integration: why each part belongs

| Component | Why it belongs | Receives | Produces | Interacts with | Emergent contribution |
|---|---|---|---|---|---|
| **① HA automation DSL** | It is the real-world artifact users write. Without it there is nothing to examine. | YAML text | Typed IR (triggers, conditions, actions, mode), source positions, coverage | ② executes it; ⑥ patches it | Grounds the tool in a real ecosystem (2M+ installs) |
| **② Temporal simulator** | Interaction bugs live in *time*: `for:` timers, delays, `single`/`restart` semantics, ordering | IR + event stream from ③ and ④ | Ordered state timeline + per-step "why" annotations | Consumes ③'s sensor events, feeds ③ actuator states, emits a timeline to the monitors | Turns static rules into behaviour |
| **③ Physical-environment model** | Rules talk to each other *through the room*: a light raises lux and a lux sensor triggers another rule. No edge in the YAML shows this. | Actuator states per area, ambient level | Sensor readings, delivered as events with report interval and deadband | Closes a feedback loop with ② | **Creates the hidden channel that static and LLM analysis miss.** SHACR's own LLM+KG recall on this class: 0.52. |
| **④ Property-based exploration with shrinking** | No human or LLM can enumerate thousands of evenings | Environment command generators, seed, budget | Failing sequences shrunk to a minimal, replayable form | Drives ②+③; asks ⑤ whether a run is a violation | Turns "possible" bugs into a **concrete, minimal story** |
| **⑤ EARS house spec** | It defines what "haunted" means *for this house*. It uses the same notation Kiro uses for software requirements. | User sentences | Deterministic monitors (invariant, response, stability) | Judges ②'s timelines for ④ | Gives the search a target. Makes the result the user's own requirement, not a heuristic. |
| **⑥ Haunted digital-twin replay** | People understand a causal chain when they *see* it on a floorplan | Counterexample + layout | Animated, scrubbable explanation; before/after comparison | Reads ④'s output and ⑥ fix results | Makes the capability legible in 5 seconds (Design and Presentation) |

**Emergent capability.** *"Given your rules and your house spec, this is the shortest sequence of real-world events in which your automations, talking through time and through the room, break the spec. Here it is on your floorplan. Here is a change, and here is what the same search found after it."*

Static analysis cannot produce this. An LLM cannot produce it. A single-automation tester cannot produce it. Each of the six parts is required.

### Counterfactual test (automated where marked ✅)

| Remove… | What disappears | Automated check |
|---|---|---|
| ① DSL | The product has no input | n/a |
| ② Temporal simulator | `single`/`restart` and `for:` ghosts; any timeline | ✅ fixtures fail |
| ③ Environment model | **The lux feedback loop becomes undetectable** (no YAML edge links light → lux) | ✅ MWP-5(b): ghost found with env, not found without |
| ④ Exploration | Only hand-written scenarios remain; there are no minimal counterexamples | ✅ shrink-minimality test |
| ⑤ EARS spec | Only the built-in oscillation heuristic remains; user intent (doors, comfort) is lost | ✅ Phantom-door fixture is only found when the spec exists |
| ⑥ Twin | The capability survives, but understanding collapses (Presentation and Design) | Usability check (5-second test with a non-HA user) |

## 3. Subsystem audits and final designs

### 3.1 Parser

- **Library:** `yaml` (eemeli). Use `parseDocument` with `LineCounter` for line/column positions.
- **Custom tags:** `!secret`, `!include`, `!include_dir_*`, `!input`, `!env_var`. All are resolved to a `Stub` value with a diagnostic; **nothing is read from disk or the environment**.
- **Syntaxes:** a normaliser maps `trigger`/`triggers`, `platform`/`trigger`, `service`/`action`, and `condition`/`conditions`, `action`/`actions` (both forms; old syntax is still supported per the 2024.10 release notes [V]).
- **Input shapes:**
  - a top-level list (automations.yaml)
  - a single automation mapping
  - an `automation:` key with a list
- **Supported subset (P0):**

| Area | Supported |
|---|---|
| Triggers | `state` (entity_id list, from, to, for); `numeric_state` (entity_id, above, below, for) |
| Conditions | `state`, `numeric_state`, `and`, `or`, `not`. `time` condition is P1. |
| Actions | `light.turn_on/off/toggle`, `switch.*`, `input_boolean.*`, `lock.lock/unlock`, `delay` (fixed). `choose`/`if` are P1. |
| Modes | `single`, `restart`. `queued`/`parallel` → parsed, flagged "approximated as single". |

- **Unsupported → `Opaque` node.** Trigger/condition semantics become **non-deterministic choice** (an over-approximation). Opaque actions → no-op plus a warning. Both are listed in the coverage panel.
- **Errors:** YAML syntax errors (line and column), schema errors (Zod with a path), unknown domains. The parser never throws to the UI; it returns `Diagnostics[]`.

### 3.2 Temporal simulator (smallest reliable subset that still shows the innovation)

**State:** `Map<entityId, {state, attributes, lastChanged}>`, a virtual clock `t` in ms, and a priority queue of `(time, seq, event)`.

**Events:**
- `StateChanged(entity, old, new)`
- `TimerFired(runId|triggerWaitId)`
- `SensorReport(entity, value)`
- `EnvCommand(...)`

**Trigger semantics (from HA docs [V]):**

| Trigger | Semantics |
|---|---|
| `state` with `to`/`from` | Fires on a matching transition. Attribute-only changes are ignored when from/to is set. |
| `state` + `for` | A wait starts on each matching transition. With `to` set (or neither `from` nor `to`), the wait is cancelled by any change away from the state that started it. With only `from` set, the wait continues until the entity returns to the state it left. Moving to another listed `to` state restarts the timer only if that transition also matches `from` (or `from` is unset); with `from: x, to: [a, b]`, a → b cancels the wait and starts none. Single-state "leave and return" restart is settled by HA source; HA scenario S3 checks it against real HA. Source: [state.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/homeassistant/triggers/state.py) and [event.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/event.py) at commit e8ded26 (`dev`). |
| `numeric_state` | **Fires only on crossing** from not-matching to matching. "It does not keep firing while the value stays on the same side." With `for`, the value must stay in range for the duration. |
| Setting a state to its current value | Produces no state-change event. |

**Conditions** are evaluated **once**, at trigger time [V].

**Mode semantics (HA docs [V]):**
- `single`: a new trigger while running is ignored, and logged as "Already running".
- `restart`: conditions are checked first. If they fail, the current run continues and nothing else happens. If they pass, the current run is stopped, *including a running `delay`*, and a new run starts. Source: `AutomationEntity.async_trigger` in [entity.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/components/automation/entity.py) checks conditions before `Script.async_run` in [script.py](https://github.com/home-assistant/core/blob/e8ded26fca255866f03899bc0e75f8c372c18ff9/homeassistant/helpers/script.py) applies the mode (home-assistant/core `dev`, commit e8ded26, read 2026-11-30).

**Cascade ordering (undocumented in HA [V]) — our assumption A-ORD:**
- Each action's state change is applied immediately.
- Its `StateChanged` event is enqueued FIFO at the current instant.
- Triggered runs start in queue order.
- **This assumption is tested against real HA** (scenarios S1–S3). Any mismatch is reported, not hidden.

**Termination:**
- **Cascade bound:** 1,000 events at the same instant. Exceeding it is reported as a `RunawayLoop` ghost.
- **Horizon bound:** per run, a maximum of 24 simulated hours.
- **Clock:** event-jump. Time always advances to the next queued event, so long `for:` and `delay` values cost nothing.

**Determinism:** no `Date.now()` and no `Math.random()` inside the engine. Every source of nondeterminism comes from the seeded command stream.

### 3.3 Physical environment model (core, not decorative)

- **Per area:** `lux = ambientLux(area, envState) + Σ_{lights on in area} contribution(light) × brightnessFraction`.
  - Defaults: contribution 350 lx for a "living-room ceiling light", configurable in `layout.json`.
- **Sensor realism (explicit assumptions):**
  - `reportInterval` (default 2 s): the sensor publishes the current value after this interval.
  - `deadband` (default 5 lx): changes smaller than this are not reported.
  - These two parameters are why a real loop has a **period**, and why the `for:` fix only slows the loop.
- **Ambient:** controlled by the explorer's `SetAmbient(level ∈ {dark 5, dusk 80, day 600})` commands.
- **Temperature (P1):** `dT/dt = k·(T_out − T) + heater·h − window·w`. Discretised at report ticks; Euler method with a fixed step; deterministic.
- **Configurable and visible:** all parameters are shown in an "Assumptions" drawer and included in exported reports.

### 3.4 Property-based exploration

**Library:** fast-check model-based testing. The `fc.commands` arbitrary uses `fc.modelRun`. A failing run shrinks to a minimal list of commands and is **replayable via `{seed, path}`**. Commands built with `fc.commands` need a `replayPath` [V-prev, fast-check docs].

**Commands (environment only; automations are never "commanded", with one exception: `FireOpaque(automation, triggerIndex)` fires an opaque trigger, which keeps opaque-trigger nondeterminism inside the seeded command stream, §3.2):**

| Command | Domain |
|---|---|
| `Motion(area, on/off)` | n/a |
| `Presence(person, home/not_home)` | n/a |
| `Door(entity, open/closed)` | n/a |
| `SetAmbient(area, level)` | n/a |
| `ManualToggle(light)` | n/a |
| `FireOpaque(automation, triggerIndex)` | Opaque triggers only (the one exception above) |
| `Advance(Δ)` | Δ ∈ {1 s, 5 s, 30 s, 2 min, 10 min, "to next timer"} |

**Budget defaults:**
- `numRuns = 300`
- `maxCommands = 20`
- Timeout of 8 s, then the explored bound is reported.

**Check:** after every command, the simulator runs until quiescent (bounded), then the monitors evaluate the timeline so far.

**Shrinking:** fast-check shrinks command lists natively. Afterwards, a **local-minimality check** removes each command in turn and re-runs (MWP-7c).

**Output:** `{seed, path, commands[], trace[], violation}`.

### 3.5 EARS house-spec engine

- **Parser:** a hand-written tokenizer plus a recursive-descent parser covering the 3 patterns in `02` §6. No LLM and no external grammar tool.
- **Monitor IR:**

| Monitor | Fields |
|---|---|
| `Stability` | entity, maxFlips, window |
| `Invariant` | guard, forbidden, tolerance |
| `Response` | trigger, required, within |

- **Monitors are online:** they evaluate over the timeline incrementally and return the first violating index.
- **Validation:**
  - every entity exists in the IR or the layout
  - states are valid for the entity's domain
  - durations are positive
- **Error UX:** inline squiggle, plus a message such as "Expected `THE HOUSE SHALL`. Did you mean `WHILE … THE HOUSE SHALL NOT …`?"

### 3.6 Fix templates and re-verification

| Template | Applies to | Change | Why it might not work (stated in UI) |
|---|---|---|---|
| **Restart mode** | `single` automation whose re-trigger was ignored inside the counterexample | `mode: restart` | It may cut a sequence short that should finish |
| **Hysteresis band** | Lux loop: an "off when bright" numeric trigger on a sensor in the same area as the light | Set `above` to `ambient_max_expected + own_light_contribution + margin` (computed from ③) | Depends on the modelled contribution. Real sensors and other lights may differ. |
| **`for:` stabilisation** | Any numeric/state trigger that oscillates | Add `for:` | **Often only slows a loop.** Re-verification will say so. |

**Re-verification:**
1. Replay the stored counterexample on the patched IR.
2. Run fresh seeds with the same budget.
3. Compare the findings.
4. Report one of:
   - **"No violation in N sequences ≤ K events, under assumptions {…}"**
   - **"Ghost persists"** (with the new trace)
   - **"New ghost introduced"**

### 3.7 Digital twin (explains, not decorates)

| Must show | How |
|---|---|
| Which automation fired | Its card pulses. The edge from the trigger entity to the automation glows. Label: "numeric_state ↑ crossed 300 lx". |
| The environmental change | A lux "aura" fills the room. The sensor glyph shows its value, with a delay indicator for the report interval. |
| Which automation reacted | Arrow from sensor → automation → actuator |
| Loop development | A cycle counter around the room ("flip 3 of 4"), with the spec window bar filling |
| Why the spec was violated | Spec sentence highlighted in red with the violating timestamp |
| What the fix changes | Same command sequence replayed side by side, original vs. patched (P1), with the diverging step marked |

## 4. Sample houses (fixtures)

| House | Content | Provenance |
|---|---|---|
| **Hollow House** (haunted) | About 15 automations: motion-lights (`single` + delay), a lux "too bright → off" rule in the same room, a lux "dark + motion → on" rule, plus distractor automations | Each ghost pattern links to a public HA community thread describing it |
| **Quiet House** (control) | The same rooms; correct hysteresis and `restart` modes | Must produce 0 ghosts |
| **Validation set** | 3–5 minimal scenario configs using `input_boolean` / `input_number` + a template lux sensor | Used for HA agreement (`07`) |

## 5. Security and privacy (Part 12)

| Area | Control |
|---|---|
| YAML parsing | `yaml` library with custom tags mapped to stubs. No tag reads the filesystem or the environment. 2 MB size cap. Alias / "billion laughs" protection via the library's `maxAliasCount` option (set explicitly). |
| Malicious input | Values are treated as data only. No Jinja/template evaluation. No `eval`. Entity IDs are rendered as text (React escapes them). The SVG is built from our own components, never from user markup. |
| Browser execution | The engine runs in a Web Worker. A Content Security Policy blocks inline scripts and third-party script origins. **Runtime has no network calls**, asserted by the e2e test (MWP-3d) and by CSP `connect-src 'self'`. |
| File upload | `.yaml`/`.yml`/`.txt` only. Read via FileReader as text. Size check before parsing. |
| Persistence | Optional `localStorage` of the last workspace, wrapped in try/catch. Share links use the URL **fragment**, which is never sent to the server. A "Clear local data" button. |
| Dependencies | A minimal set: react, yaml, fast-check, zod, codemirror (if used), comlink. Run `pnpm audit` in CI. Lockfile committed. Versions pinned. |
| Secrets | The product has none. The validation harness uses an HA long-lived token from an untracked `.env`. A Kiro `PreToolUse` guard blocks writing `.env` or secret patterns into tracked files. |
| External AI | **None in the product.** Benchmark LLM calls are a separate script, run on synthetic configs only. |
