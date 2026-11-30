# 07: Testing and Validation Plan

**Nothing in this document has been run yet.** All results tables are templates and must be filled in only with real outputs.

## 1. Test architecture

| Layer | Scope | Tooling | Gate |
|---|---|---|---|
| **Unit** | Parser normaliser, tag stubs, each trigger/condition/action evaluator, mode logic, env model formulas, EARS tokenizer and parser, monitors, fix templates | Vitest | Kiro `PostFileSave` hook + CI |
| **Property-based** | Engine-wide invariants (see §2) | fast-check (in Vitest) | CI. The seed is printed on failure. |
| **Integration** | YAML → IR → simulator → monitors → explorer → counterexample → fix → re-verify, on fixture houses | Vitest + golden JSON | `sample-house-golden` hook + CI |
| **Regression** | Every ghost found once must be found again. Every fixed bug gets a regression test or property. | Golden findings + `bugfix-*` specs | CI |
| **E2E** | Workflow "sample → investigate → replay → fix → re-verify → export" | Playwright (Chromium) | Pre-deploy |
| **UI / accessibility** | axe scan, keyboard-only run of the workflow, reduced-motion snapshot, viewport sweep at 375 / 900 / 1280 / 1920 | Playwright + @axe-core/playwright | Pre-deploy |
| **Performance** | Hollow House investigation time with the default budget | Benchmark script, 5 runs, median reported | Recorded in the README |
| **External: real HA agreement** | §3 | Docker HA + driver | Results in `validation/REPORT.md` |
| **External: AI-reviewer benchmark** | §4 | Script + raw outputs | `bench/RESULTS.md` (P1) |

## 2. Property-based tests (engine)

| ID | Property |
|---|---|
| PB-1 | Legacy-syntax and modern-syntax renderings of a random IR parse to the same IR |
| PB-2 | `parse` never throws on arbitrary YAML text (fuzz); it returns diagnostics |
| PB-3 | Determinism: the same {config, spec, seed, commands} produces an identical trace |
| PB-4 | Virtual time is non-decreasing across every trace |
| PB-5 | `single` mode: never more than one active run per automation |
| PB-6 | `restart`: after a re-trigger with passing conditions, no action from the previous run executes |
| PB-7 | `numeric_state`: no two consecutive firings without an intervening non-matching value |
| PB-8 | Cascade bound: no command produces more than 1,000 same-instant events without a RunawayLoop finding |
| PB-9 | **Planted-ghost meta-property:** for a randomly generated clean house plus one planted lux loop or `single`-mode bug, the explorer finds it within the default budget |
| PB-10 | Clean generated houses produce 0 findings, up to monitors the generator guarantees cannot fire |
| PB-11 | Shrunk counterexamples are locally minimal: removing any one command removes the violation |
| PB-12 | Monitors agree with a brute-force reference implementation on random timelines |
| PB-13 | A fix reported as verified shows no violation when the original counterexample is replayed |

## 3. Real Home Assistant agreement protocol

### 3.1 Setup (dev-time only)

- **Container:** `ghcr.io/home-assistant/home-assistant:stable`, pinned to the digest of the image actually used, and that digest recorded.
- **Configuration:** a minimal `configuration.yaml` with helpers standing in for devices:

| Helper | Stands in for |
|---|---|
| `input_boolean.living_light` | Light |
| `input_boolean.living_motion` | Motion sensor |
| `input_number.living_ambient` | Ambient lux |

- **Lux sensor with emulated report latency:** use `input_number.living_lux`, written by a dedicated *sensor-reporter* automation (`mode: restart`). It triggers on any change of `living_light` or `living_ambient`, waits `delay: 2 s`, then sets `living_lux = ambient + (350 if light on else 0)`.
  - **Why not a plain state-based template sensor?** The docs say such a sensor updates "as soon as any of the referenced data in the template updates" [V]. That would turn S1 into a **zero-delay** loop that floods the instance. Real sensors also report with latency.
  - Hauntproof is configured with the same 2 s report interval.
  - **Safety:** the driver turns off all scenario automations after 30 s or 20 flips, whichever comes first.
- **Driver:** a Node script that calls `POST /api/services/input_boolean/turn_on` and similar endpoints. These calls change real state; the harness deliberately does **not** use `POST /api/states`, whose effect on automations is undocumented [V]. The driver captures every `state_changed` event over the WebSocket API with timestamps.
- **Comparison:** the same scenario YAML is fed to Hauntproof with **identical environment parameters** (2 s report interval). The sensor-reporter automation itself is replaced by Hauntproof's environment model. That substitution is the thing being cross-checked. The two **ordered state sequences** are compared per entity, with a timing tolerance of ±1 s for real-time delays.
- **Honesty about scope:**
  - This validates **automation semantics** (triggers, conditions, modes, timers, cascade ordering) together with the **coupling**.
  - It does **not** validate real-world lux physics, because HA's template sensor encodes the same formula.
  - Physical realism is an assumption and is labelled as one.

### 3.2 Scenarios

| ID | Scenario | Initial conditions | Stimulus | Expected (from HA docs) | Hauntproof result | Real HA result | Agree? |
|---|---|---|---|---|---|---|---|
| **S1** | Lux feedback loop. A: triggers on motion → on OR lux below 50; condition motion on and lux < 50; action light on. B: lux above 300 → light off. | ambient 10, light off, motion off | motion on | Oscillation at about one flip per 2 s: light on → (2 s) lux 360 → B off → (2 s) lux 10 → A on → … The oscillation monitor fires. The flip count over 30 s is compared. | _to fill_ | _to fill_ | _to fill_ |
| **S2** | `single` vs `restart` motion light. A: motion → on → light on, delay 10 s, light off. | light off | motion on at t0; motion off at t3; motion on at t7 | `single`: light off at t10 while motion is on. `restart`: light off at t17. | _to fill_ | _to fill_ | _to fill_ |
| **S3** | `state` + `for:` reset. A: door open `for: 5 s` → turn on alarm helper. | door closed | open t0, close t3, open t4 | Fires at t9 (not t5) | _to fill_ | _to fill_ | _to fill_ |
| S4 (P1) | `numeric_state` no re-fire | lux 400 | lux 350 → 320 → 280 → 330 | B fires at the first crossing above 300 only, and again only after dropping below then rising above | _to fill_ | _to fill_ | _to fill_ |
| S5 (P1) | `restart` with failing condition | as S2, condition `input_boolean.enabled` on | re-trigger while enabled = off | The previous run is **not** restarted (per docs: "only restarts if its conditions are met") | _to fill_ | _to fill_ | _to fill_ |

**Record per scenario:**
- definition files
- HA version and image digest
- raw WebSocket capture
- the HA automation traces (downloaded JSON)
- the Hauntproof trace
- diff
- verdict
- known limitations

**Disagreement procedure:**
1. Reproduce the disagreement 3 times.
2. Inspect the HA trace.
3. Classify the cause as *our bug*, *our assumption (e.g., A-ORD)*, or *HA nondeterminism*.
4. Open a bugfix spec if the cause is our bug.
5. Report disagreements that remain **in the README and the video** rather than removing the scenario.

## 4. AI-reviewer benchmark protocol (P1-1)

**Pre-registration.** Before running either tool, commit `bench/PROTOCOL.md` containing:
- the bug set and controls
- the scoring rubric
- the exact prompt
- the model ID and parameters

Git timestamps serve as the evidence.

**Dataset (20 configs)**

| Group | Count | Description |
|---|---|---|
| Interaction bugs | 10 | Authored from documented community patterns and linked to their sources: 3 environment-mediated (lux loop variants), 3 timing (`single`/`restart`, `for:`), 2 cross-automation state conflicts, and **2 that rely on constructs outside our supported subset** (templates), so the benchmark is not tailored to our engine |
| Clean controls | 10 | Similar structure, no bug. These are required to measure false positives. |

**Each item:**
- automations YAML
- a one-sentence natural-language intent, given to both tools
- for Hauntproof only, the equivalent EARS house spec
- a ground-truth label with the mechanism

**Arms**

| Arm | Setup |
|---|---|
| A. AI-only review | A named model (record the exact ID; preferably the same family SHACR tested, Claude Sonnet-class), temperature 0 where supported, fixed prompt asking "Will these automations cause the described intent to be violated? Explain the mechanism." 3 runs per item. |
| B. Hauntproof | Seed 42 + 2 more seeds, default budget, with the EARS house spec |

**Scoring**
- **True positive:** a bug is flagged *and* the stated mechanism matches the label.
- **False positive:** a clean control is flagged.
- **False negative:** a bug is missed or given a wrong mechanism.
- A second team member scores Arm A **without seeing which items are controls**, where feasible.

**Report:** TP, FP, FN, precision, recall, F1 per arm, per category, and runtime. **Publish all raw outputs.** Report the result even if Arm A wins. Discuss the out-of-subset items explicitly.

**Cost and privacy:** synthetic configs only; small API cost [A]. This is never part of the product.

## 5. Release-blocking conditions (no ship if any is true)

1. Any MWP acceptance test (`02` §4) fails on the deployed build.
2. Determinism property PB-3 fails.
3. The Quiet House shows any ghost, or the Hollow House misses a P0 ghost, in the golden run.
4. The `for:`-only lux fix is reported as fixed (MWP-10c).
5. The deployed app makes any network request after load (e2e check), or the CSP is missing.
6. `/.kiro` is missing from the repo or listed in `.gitignore`; the license is not detected on GitHub; the repo is private.
7. The video is ≥ 3:00 or shows a feature that does not work as shown.
8. The README or video states a number not reproducible from the repo (agreement, benchmark, performance).
9. A critical accessibility failure: workflow not completable by keyboard, or an axe "critical" violation.
10. A secret appears anywhere in git history (run a secret scan).

## 6. Release checklist

- [ ] All MWP acceptance tests are green in CI on the release commit
- [ ] Golden findings unchanged, or the change is intentional and recorded in the journal
- [ ] HA agreement report committed (S1–S3 minimum), with any disagreements disclosed
- [ ] Benchmark results committed, or "not run" stated plainly
- [ ] Performance median recorded
- [ ] Deployed URL works in incognito on Chrome, Firefox and Safari (desktop) and on a phone (read-only flow)
- [ ] README includes: what it does, quick start, supported subset, assumptions, explored-bound meaning, related work (SHACR, Automation Test Kit, HA_SmartBlock, Spook, IoTSan/IoTCheck), validation results, third-party code disclosure, license
- [ ] `/.kiro` contains specs, steering, hooks and agents; Kiro journal committed
- [ ] YouTube video public, < 3:00, project working in the first 15 s, a spec/hook/steering file shown on screen
- [ ] Devpost: category Frankenstein; "Kiro" in Built With; Kiro write-up mapped to the rules' questions; URL; repo; video; bonus fields only if eligible
- [ ] Submitted by Fri 4 Dec 10:00 PT

## 2.5 Frontend phase gates

Frontend validation is split at the same boundary as the implementation specs:

- **M8a shell gate:** production and test builds, Tailwind token/contrast checks, parser diagnostics, labelled mock exclusion, keyboard shell flow, axe on landing/workspace states, reduced-motion behaviour, 375/900/1280/1920 viewport sweep, CSP, same-origin assets only, and no requests after load.
- **M8b twin gate:** worker protocol lifecycle, cancellation and stale-message tests; deterministic trace projection; keyboard replay and focus return; SVG/text evidence parity; fix outcome wording including the `for:` regression; export/share schema and size checks; axe and no-network checks across replay, fix, timeout, missing-layout, and failure states.

The M8a test build may use labelled mocks. The M8b production gate must consume a real worker result. A screenshot, precomputed result, or passing mock flow does not satisfy the deployed-build acceptance test.
