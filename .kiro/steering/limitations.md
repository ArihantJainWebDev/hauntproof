---
inclusion: auto
name: limitations
description: "Use when writing README, UI copy, reports or claims about accuracy, coverage or compatibility"
---

# Limitations and claims

Source: docs/planning/02 §7–8, 03, 07, 01, 09.

## Never claim

- "Proves your home is safe", "safe", "guaranteed", "AI-powered".
- "Fully compatible with Home Assistant".
- "First tool to …". The technique exists in published research (SHACR, 2026).
- Any number not reproducible from the repo (agreement, benchmark, performance).
- Benchmark results before the benchmark has been run. Validation and benchmark tables are templates until filled with real outputs.
- Features not built (for example Kiro Crew, Powers, live HA import, history import).
- A fix as "verified" or "fixed" beyond the stated bound. Phrase results as "No violation found in N sequences of ≤K events under these assumptions".

## May claim (when true)

- "Searches N event sequences of up to K events".
- "Agrees with real Home Assistant on the M scenarios we tested (results in repo)", only after the harness has run.
- "A minimal counterexample: removing any step makes the violation disappear", only when the local-minimality check passed.
- "In our pre-registered benchmark, X vs Y", only if run.

## Supported subset

- Triggers: `state` (with `for`), `numeric_state` (with `for`).
- Conditions: `state`, `numeric_state`, `and`, `or`, `not`.
- Actions: `light.*`, `switch.*`, `input_boolean.*`, `lock.lock/unlock`, fixed `delay`.
- Modes: `single`, `restart`. `queued`/`parallel` are approximated as single.
- Environment channel: lux only in P0 (temperature is P1).
- House spec: three EARS patterns (ubiquitous flip-count, state-driven WHILE, event-driven WHEN). `IF … THEN` and `WHERE` are out of scope.
- House-spec states cannot be quoted: a state with a space, or named like a keyword (for example `in`), cannot be written.
- House spec size cap: 64 KB (65,536 bytes UTF-8).

## Not supported

- Templates and Jinja evaluation, `choose`/`if` and `time` conditions (P1), sun and time triggers (P1/P2), blueprints' `!input` resolution, `!include` and `!secret` contents.
- Unsupported constructs become opaque nodes: unsupported triggers/conditions are modelled as non-deterministic choice (over-approximation), unsupported actions as no-ops, all listed in the coverage panel. Keys listed as ignored (see the ignored-keys item below) are not opaque nodes and are not listed in the coverage panel.
- Writing to a live HA instance, accounts, backend, stored user data, an LLM in parsing, simulation, checking or fixing.

## Assumptions to disclose

- **A-ORD:** cascade ordering is FIFO at the current instant. HA does not document an ordering. Tested only on the HA scenarios actually run.
- Runaway findings depend on assumption A-ORD-2 (a run executes inline up to its first non-zero `delay`): automations that trigger each other with no non-zero `delay` all run at one simulated instant until the cascade bound is reached, and the report lists them in the modelled start order; Home Assistant documents no such order, and the cascade bound is a Hauntproof limit, not a Home Assistant behaviour.
- A `not` condition over a `numeric_state` condition whose entity has a non-numeric state (for example `on`) differs from Home Assistant: Hauntproof counts the inner condition as false, so the `not` passes, while Home Assistant reports an error and the automation's conditions fail.
- Attributes are not modelled, which differs from Home Assistant: a `state` trigger with neither `from` nor `to` never fires on an attribute-only change, and a trigger or condition with `attribute:` is treated as an unknown and listed in the coverage panel.
- A trigger's `variables:` key is accepted and ignored. Hauntproof assumes it does not change which state changes fire the trigger; this is inferred from Home Assistant source and not tested against Home Assistant. A `variables` template that fails to render may stop the run in Home Assistant, but not in Hauntproof.
- Home Assistant's config validation rejects these configurations, but Hauntproof accepts and analyses them: a trigger with both `trigger:` and `platform:` (Hauntproof warns and uses `trigger:`), a `state` trigger whose `from` or `to` holds a number (Hauntproof reads it as a string), and a `numeric_state` trigger with neither `above` nor `below`, or with `above` greater than `below`; a `state` condition whose `state` value holds a number or a boolean (Hauntproof reads it as a string); and an action with both `action:` and `service:` (Hauntproof warns and uses `action:`).
- A `state` condition whose `state` value names an `input_select`, `input_text`, `input_number`, `input_boolean` or `input_datetime` entity is compared with that text as a literal string. Home Assistant compares it with that entity's current state, so the condition can pass or fail differently.
- A trigger, condition or action with `enabled: false`, or with an `enabled` value that is neither true nor false (for example a template), is treated as an unknown and listed in the coverage panel. Such a trigger may fire at any point in a run and such a condition may pass or fail, although Home Assistant never fires a disabled trigger and skips a disabled condition. Such an action is never run, although Home Assistant renders a templated `enabled` each time the step runs and may run the action, so a ghost that needs that action can be missed. A condition used as a step inside `actions:` is always an unknown no-op, whatever its `enabled` value, including a template: the steps after it always run in Hauntproof, while Home Assistant stops the run when the condition fails, or, with a templated `enabled`, when the template renders true and the condition then fails. So Hauntproof can report a ghost that Home Assistant would not show, and can miss a ghost that needs the run to stop at that step.
- Keys on `state` and `numeric_state` triggers and on `state`, `numeric_state`, `and`, `or` and `not` conditions are modelled, accepted as having no effect, or turned into an unknown, except `match` on a `state` condition. Actions and automations are not checked key by key. The keys below are ignored and get no coverage entry. They are the known cases found by reading the parser, not a complete list of Home Assistant keys.
  - `match` on a `state` condition. With `match: any`, Home Assistant passes the condition when one listed entity matches; Hauntproof requires every listed entity to match. Other `match` values, which Home Assistant rejects, are ignored too.
  - On a service action: `data` keys other than `entity_id`, `area_id` and `device_id` (for example `brightness: 0`, which turns a light off in Home Assistant); `data` or `target` given as a template; `data_template`, including an `entity_id` inside it; the `target` keys `floor_id`, `label_id` and `exclude`; and `service_template` next to `action` or `service`.
  - Any other key on a service or `delay` action, including a second action type such as `delay` next to `action`. Home Assistant rejects these configs.
  - On an automation: `initial_state: false` (the automation starts turned off in Home Assistant, but runs in Hauntproof) and any key Home Assistant does not accept.
  - Accepted and ignored on the assumption, inferred from Home Assistant source and not tested, that they have no effect in the supported subset: `response_variable`, `continue_on_error`, `alias` and `note` on actions; `description`, `trace`, `max`, `max_exceeded`, `variables` and `trigger_variables` on automations; and `variables` on triggers (see **Trigger `variables:`**).
- Hauntproof assumes every entity an automation names exists, starting in a default state for its domain (assumption R-26). In Home Assistant, a condition on an entity that does not exist reports an error.
- Environment parameters are modelled assumptions, not measurements: light contribution (default 350 lx), report interval (default 2 s), deadband (default 5 lx), ambient levels. They are shown in the Assumptions drawer and exported reports.
- The modelled lux sensor reports one report interval after the last lux change, and a further change before the report restarts that wait with the latest value; this is an assumption, not a measured sensor behaviour.
- Built-in oscillation monitor threshold (more than 4 automation flips in 60 s) is a modelled assumption, not a measurement.
- House-spec FLIP rules count only automation-caused flips, so a FLIP rule on a sensor (or any entity changed only by the environment or by hand) can't be violated.
- House-spec `WHILE` (Invariant) rules count a forbidden state only when an automation write entered it. A forbidden state from the starting states, a sensor, the environment or a manual change (for example `ManualToggle`) never starts a violation, so a `WHILE` rule can't catch a person switching the light off by hand.
- House-spec `ABOVE`/`BELOW` match only finite numbers, strictly; `unknown`, `unavailable`, non-numeric strings and `nan` never match. This differs from HA's `numeric_state`.
- **Brightness:** in P0 every light that is on counts at full brightness (brightnessFraction = 1). Dimmed lights are not modelled.
- HA agreement validates automation semantics and coupling, not real-world lux physics (the harness's template formula encodes the same model).
- Exploration is bounded (defaults: 300 runs, ≤20 commands, 8 s timeout, 24 simulated hours per run). A result of "no violation" is a bound, not a proof.
- A single-state `for:` leave-and-return timer restart was inferred before M9. S3 now agrees with real Home Assistant on that behaviour in the three recorded runs; other `for:` variants remain outside the agreement claim.
- Hysteresis fix depends on the modelled light contribution. Real sensors and other lights may differ. `for:` often only slows a loop. Restart mode may cut short a sequence that should finish.
- A trigger with `for: 0` behaves like a trigger without `for:`, but the `for:` stabilisation fix treats it as already having `for:` and does not patch it.
- Unvalidated product assumptions: users will write EARS specs; misconfigurations are common; installers would use the tool.

## Evidence caveats

- SHACR (arXiv 2606.22312) is a preprint with internal inconsistencies (63 scenarios vs 88 class instances; physical 19 vs 26 implied; micro-F1 0.78 vs 0.71; identical Gemini rows for Exp 1 and Exp 2). Cite with caveats.
- Correct SHACR claim: "Even a purpose-built LLM + knowledge-graph system recalled 52% of environment-mediated conflicts. A YAML-only LLM scored F1 0.59–0.72 overall." Do not say LLM reviewers have 0.52 recall.
- The community threads on lux feedback were seen via search summaries only. Open and read each before linking.
- Do not cite ha-automation-backtest unless re-verified.
- The "2 million+ installations" figure is from an Open Home Foundation report seen via search (lower reliability).
- Kiro's PBT library for TypeScript is undocumented. Verify in the IDE before claiming fast-check integration with Kiro Correctness. The product itself uses fast-check regardless.
- The `tasks.md` on-disk format and some hook trigger identifiers are undocumented. Do not claim them.
- No validation, benchmark or performance result exists until it has actually been run.
