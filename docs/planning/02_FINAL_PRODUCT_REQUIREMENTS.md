# 02: Final Product Requirements: Hauntproof

## 1. Identity (frozen)

| | |
|---|---|
| **Name** | Hauntproof |
| **Tagline** | *Find the ghosts that live between your automations.* |
| **Category** | Frankenstein |
| **One-sentence product** | Given a home's Home Assistant automations and a short house specification written in EARS, Hauntproof simulates real-world event sequences on HA's timing semantics and a physical-environment model. It returns the **shortest replayable sequence** in which automations interact to break the specification, and it re-checks a proposed fix within stated bounds. |
| **What it is not** | A YAML validator, a linter, an AI assistant, or a single-automation tester. |

### 20-second explanation for a non-technical judge

> "Smart homes run on rules like 'if it's dark, turn the light on' and 'if it's bright, turn the light off'. Each rule looks fine on its own. But the light makes the room bright, so the second rule switches it off, the room goes dark, and the first rule switches it back on. Forever. Hauntproof plays out thousands of possible evenings in a simulated house, finds the shortest story where your rules fight, shows it to you step by step, and checks whether the fix really stops it."

## 2. Problem and evidence

| Claim | Evidence | Status |
|---|---|---|
| Automations interact through the physical environment, for example a lux sensor reacting to its own light. | Community threads: "I turn on the lights when the luminance (lux) is low but then…"; "Motion sensor and too high lux after light got on and off"; "How to stop a motion feedback loop triggering a light when it's turned off"; "unstable morning light sensor automation trigger". Users report hysteresis, `for:` delays and guards as fixes. | [V] via search summaries. Read and link the threads directly before submission. |
| HA's built-in testing works on single conditions or actions. Simulated triggers fire real automations on real devices. Only the last 5 traces are kept by default. | HA "Testing automations" docs | [V-prev] |
| Users ask for simulation and testing. | WTH and feature-request threads from 2022–2024 (low engagement) | [V-prev] |
| An LLM alone is a weak substitute. | SHACR Table XII: YAML-only Claude Sonnet 4 F1 0.59 zero-shot, 0.72 with 3-shot. Table XI: SHACR's own semantic-class recall 0.52. | [V] (paper tables, with caveats from `01` C3) |
| Audience size | Open Home Foundation reports "2 million+" active installations (2025). | [V-prev] via search |

**Unvalidated assumptions, stated openly:**
- Users will write EARS house specs.
- Safety-relevant misconfigurations are common.
- Installers would use the tool.

## 3. Users and jobs

| User | Job to be done | Hauntproof moment |
|---|---|---|
| HA power user (primary) | "Something in my house keeps flipping. Why?" / "Will my new automation fight the old ones?" | Load YAML, run an investigation, watch the ghost replay, apply the fix. |
| Installer / integrator | "Hand a client a house whose automations don't fight." | Run the house spec and export a report. |
| Blueprint author | "My blueprint shouldn't loop with common companions." | Run against a sample house. |

## 4. Minimum Winning Product: capabilities and strict acceptance tests

A capability is **complete only when its acceptance test passes end to end in the deployed build**. A UI on its own does not count.

| # | Capability | Strict acceptance test |
|---|---|---|
| MWP-1 | **Load or import automation YAML** | (a) Loading "Hollow House" shows 12–25 automations parsed. (b) Pasting a file with `!secret` and `!include` tags does not crash, and shows a "stubbed" diagnostic. (c) A file > 2 MB is rejected with a clear message. (d) Invalid YAML shows line and column. |
| MWP-2 | **Parse supported automations** | (a) Legacy (`trigger:`/`platform:`/`service:`) and modern (`triggers:`/`trigger:`/`action:`) forms of the same automation produce **identical IR** (property test, ≥100 generated automations). (b) An unsupported construct (e.g. a `template` trigger) becomes an `opaque` node and appears in the coverage panel with the reason and line. |
| MWP-3 | **Define house behaviour in EARS** | (a) The three supported patterns parse (examples in §6). (b) An unknown entity gives an error naming the closest existing entity. (c) A malformed sentence reports the token position and the expected pattern. (d) No network call is made during parsing (asserted in an e2e test). |
| MWP-4 | **Simulate temporal interactions** | (a) Passes the semantics fixtures: `state` `for:` timer resets when the state leaves before expiry; `numeric_state` fires only on crossing; conditions are evaluated once at trigger time; `single` ignores re-triggers while running; `restart` cancels a pending `delay`. (b) Same seed and same commands produce a byte-identical trace (property test). |
| MWP-5 | **Model physical environmental feedback** | (a) Turning on `light.living` raises `sensor.living_lux` by the configured contribution after the configured report interval. (b) With the environment model disabled, the Hollow House lux-loop ghost is **not** found. With it enabled, it **is** found. This is the counterfactual test, and it is automated. |
| MWP-6 | **Discover an interaction bug** | On the Hollow House with seed 42 and default budget, the investigation finds (i) the lux feedback loop and (ii) the motion-light premature-off ghost (`single` mode), within ≤10 s on a mid-range laptop (measured, and reported in the README). On the Quiet House it finds **0 ghosts**. |
| MWP-7 | **Minimal reproducible counterexample** | (a) The shrunk counterexample for the lux loop has ≤6 environment commands. (b) Replaying it from the stored seed and path reproduces the violation in a fresh session. (c) Removing any single command from the shrunk trace makes the violation disappear (local-minimality check, automated). |
| MWP-8 | **Display the causal sequence visually** | For each step the UI shows: the environment event, the sensor change, which automation fired and **which trigger matched** (e.g. "numeric_state crossed above 300"), its action, and the resulting state. Keyboard-scrubbable timeline. Screen reader announces each step (aria-live). |
| MWP-9 | **Generate a proposed fix** | For each ghost class at least one deterministic template applies: `single` → `restart` mode; hysteresis band (off-threshold set above the light's own modelled contribution); `for:` stabilisation. The patch is shown as a YAML diff with source lines. |
| MWP-10 | **Re-run to check whether the violation remains** | (a) Re-verification replays the original counterexample **and** runs fresh seeds within the same budget. (b) The result is phrased as "No violation found in N sequences of ≤K events under these assumptions…", never as "safe". (c) **The lux-loop `for:`-only fix must be reported as *not fixed*** (the loop survives with a longer period), proving the checker is not window-gamed. |

## 5. Functional requirements (EARS, for our own Kiro specs)

```
REQ-P1  WHEN a user loads a YAML document THE SYSTEM SHALL parse it locally without any network request.
REQ-P2  WHEN an automation contains a construct outside the supported subset THE SYSTEM SHALL represent it as opaque and list it in the coverage report with its source line.
REQ-S1  WHEN two runs use the same configuration, house spec, seed and budget THE SYSTEM SHALL produce identical traces and findings.
REQ-S2  WHEN a single cascade exceeds 1,000 internal events within one simulated instant THE SYSTEM SHALL stop the cascade and report a runaway-loop ghost.
REQ-E1  WHILE the environment model is enabled THE SYSTEM SHALL update each modelled sensor from the current actuator states after the configured report interval.
REQ-X1  WHEN a violation is found THE SYSTEM SHALL shrink the event sequence and store the seed and replay path.
REQ-H1  WHEN a house-spec sentence does not match a supported pattern THE SYSTEM SHALL report the position and the nearest supported pattern.
REQ-F1  WHEN a fix is applied THE SYSTEM SHALL re-run the stored counterexample and fresh sequences and report the explored bound.
REQ-U1  WHEN a counterexample is replayed THE SYSTEM SHALL show, for each step, the trigger that matched and the state change it caused.
REQ-SEC1 THE SYSTEM SHALL NOT transmit automation YAML, house specs or results to any external service.
```

## 6. House-spec language (EARS subset, deterministic)

| EARS pattern | Hauntproof form | Example |
|---|---|---|
| Ubiquitous | `THE HOUSE SHALL NOT <entity> FLIP MORE THAN <n> TIMES IN <duration>` | `THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes` |
| State-driven | `WHILE <cond> THE HOUSE SHALL NOT <entity> IS <state> FOR LONGER THAN <duration>` | `WHILE binary_sensor.hall_motion IS on THE HOUSE SHALL NOT light.hall IS off FOR LONGER THAN 5 seconds` |
| Event-driven | `WHEN <cond> THE HOUSE SHALL <entity> IS <state> WITHIN <duration>` | `WHEN group.family IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes` |

**Conditions:**
- `<entity> IS [NOT] <state>`
- `<sensor> ABOVE|BELOW <number>`
- Combined with `AND`

**Durations:** `<n> seconds|minutes|hours`

**Out of scope for P0:** the `IF … THEN` (unwanted behaviour) and `WHERE` (optional feature) patterns.

## 7. Non-goals (explicit)

- Full HA compatibility, Jinja evaluation, and integrations beyond the supported entity domains.
- Writing to a live HA instance.
- Accounts, a backend, or storing user data.
- An LLM anywhere in parsing, simulation, checking or fixing.
- Claims of safety or proof.

## 8. Claims policy (frozen)

| Allowed | Forbidden |
|---|---|
| "Searches N event sequences of up to K events" | "Proves your home is safe" |
| "Agrees with real Home Assistant on the M scenarios we tested (results in repo)" | "Fully compatible with Home Assistant" |
| "A minimal counterexample: removing any step makes the violation disappear" | "First tool to …" |
| "In our pre-registered benchmark, X vs Y" (only if run) | Any number not reproducible from the repo |
