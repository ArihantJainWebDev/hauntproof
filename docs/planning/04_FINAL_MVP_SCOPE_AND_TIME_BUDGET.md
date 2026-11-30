# 04: Final MVP Scope and Time Budget

**Unit:** person-hours of Kiro-assisted work. Each figure **includes the unit tests for that feature**. These are estimates, marked [A].

**Capacity scenarios** (see `01` §2):

| Scenario | Build capacity |
|---|---|
| A: 2 people, full-time | ≈96 h |
| B: 2 people, part-time | ≈52 h |
| C: 1 person, solo | ≈42 h |

Submission work (≈16 h) is budgeted separately and is never cut.

---

## 1. P0: Essential (the Minimum Winning Product)

| ID | Feature | Hours | Depends on | Complexity | Test effort | Risk | Judging benefit |
|---|---|---|---|---|---|---|---|
| P0-01 | Repo foundation: public GitHub repo, MIT/Apache license, pnpm workspace, CI, `/.kiro` skeleton, 7 steering files, spec drafts | 4 | none | Low | Low | Low | Stage One gate, Kiro |
| P0-02 | Parser + IR + both syntaxes + custom-tag stubs + diagnostics + coverage | 6 | 01 | Med | Med (PBT round-trip) | Med | Technical credibility |
| P0-03 | Temporal simulator: event queue, event-jump clock, `state`/`numeric_state` (+`for`), conditions subset, actions subset, `delay`, modes `single`/`restart`, cascade bound | 13 | 02 | **High** | **High** (semantics fixtures + PBT determinism) | **High** | Core innovation |
| P0-04 | Environment model: lux per area, light contributions, sensor report interval and deadband, assumptions object | 4 | 03 | Med | Med (counterfactual test) | Med | **Frankenstein centrepiece** |
| P0-05 | EARS house-spec parser (3 patterns) + online monitors + oscillation monitor + error messages | 6 | 02 | Med | Med | Low | Kiro thesis, Innovation |
| P0-06 | Explorer: fast-check `commands`/`modelRun`, budget/timeout, seed + replay path, shrinking, local-minimality check | 7 | 03, 04, 05 | Med-High | Med | Med | Core innovation |
| P0-07 | Counterexample causal annotation (which trigger matched, why) | 4 | 06 | Med | Low | Low | Design, Presentation |
| P0-08 | Fix templates (restart, hysteresis, `for:`) + re-verification + bound statement + regression detection | 5 | 06, 04 | Med | Med | Med | Impact, Innovation |
| P0-09 | UI shell and design system: React + Vite + Tailwind, landing, responsive workspace, YAML/spec editors with diagnostics, sample/file loader, run states, findings, coverage, assumptions, empty/error states, persistence and frontend test harness | 8 | 02, 05 | Med | Med | Med | Design, credibility, judge walkthrough |
| P0-10 | Haunted twin: SVG floorplan, timeline scrubber, causal-chain panel, spec-violation highlight, Daylight/Séance modes | 9 | 07, 09 | Med-High | Med (Playwright) | Med | **Design + Presentation** |
| P0-11 | Sample houses: Hollow (with linked forum provenance) + Quiet control + **pre-registered benchmark bug set** (authored, not yet run) | 3 | 02 | Low | Low | Low | Evidence integrity |
| P0-12 | **HA agreement harness**: Docker HA, config with `input_*` helpers + template lux sensor, scenario driver (WebSocket capture), 3 scenarios (S1 lux loop, S2 `single` vs `restart`, S3 `for:` reset), agreement report | 7 | 03, 04 | Med | Med | **Med-High** | Technical credibility |
| P0-13 | E2E (1 full flow) + golden regression of sample-house findings | 2 | 10, 11 | Low | n/a | Low | Reliability |
| P0-14 | Static deploy + README (related work, limits, assumptions, disclosure) | 3 | all | Low | Low | Low | Required |
| | **P0 total** | **81 h** | | | | | |
| | Contingency 18% | **15 h** | | | | | |
| | **P0 with contingency** | **96 h** | | | | | Fits **Scenario A only** (96 h), with no slack |

## 2. P1: High value. Start only when the P0 acceptance tests pass.

Listed in order of judging benefit per hour.

| ID | Feature | Hours | Depends on | Complexity | Risk | Judging benefit |
|---|---|---|---|---|---|---|
| P1-1 | **Run the pre-registered AI-reviewer benchmark** (10 bugs + 10 clean controls, fixed prompt, named model, 3 runs each, published raw outputs) | 5 | P0-11, P0-06 | Low | Med: the result may be unflattering, and that is acceptable | **High** (Innovation, Impact evidence) |
| P1-2 | Before/after side-by-side replay on the same command sequence | 3 | P0-08, P0-10 | Med | Low | High (Presentation) |
| P1-3 | **Real-user trial**: invite 3–5 HA users (HA community forum / Discord) to try the hosted app on their own configs; collect consented, anonymised feedback | 3 + calendar time | P0 deployed | Low | Med: may get no responses | **High** (Impact). Only report what actually happens. |
| P1-4 | HA scenarios S4 (numeric_state no re-fire) and S5 (`restart` with a failing condition) | 3 | P0-12 | Low | Low | Med |
| P1-5 | Temperature channel + "Vampire" example (heater vs. open window) | 4 | P0-04 | Med | Med | Med (second environment ghost) |
| P1-6 | `choose`/`if` actions + `time` condition | 4 | P0-03 | Med | Med | Med (real-config coverage) |
| P1-7 | Blog post + social post (bonus prizes) | 2 | P0 deployed | Low | Low | Bonus only |
| P1-8 | Kiro Crew companion (nightly séance + Telegram alert) | 10 | P0 + CLI | High | High | Bonus $1,000 + Kiro breadth. **Realistically out of reach.** |

## 3. P2: Optional. Only if P0 and P1-1 to P1-4 are complete.

| ID | Feature | Hours | Note |
|---|---|---|---|
| P2-1 | "Fork your real day": import HA history, seed exploration from it | 6 | Strong for Impact, but needs per-user data; better as post-hackathon work |
| P2-2 | `queued`/`parallel` modes | 4 | n/a |
| P2-3 | CLI / GitHub Action | 3 | n/a |
| P2-4 | Optional English → EARS drafting with an LLM: off by default, client-side key, never used for a verdict | 5 | Low value; risks the "decorative AI" critique. **Recommend not building.** |
| P2-5 | Package as a Kiro Power | 3 | n/a |

## 4. Recommended removals (explicit)

| Feature | Reason |
|---|---|
| 3D twin | High cost, adds nothing to the explanation |
| Breadth-first exhaustive search | Fast-check with a bounded budget is sufficient. Exhaustiveness claims are risky. |
| Doppelgänger order-permutation search | Order is undocumented in HA. Validate the ordering assumption first. |
| LLM fix generation | Deterministic templates are more trustworthy |
| Bedrock or any server backend | Not needed; removes cost and privacy risk |
| Sun and time triggers in P0 | Not needed for the two P0 ghosts. Moved to P1-6/P2. |

## 5. Time budget by scenario

### Scenario A: about 96 h build + 16 h submission

| Block | Hours |
|---|---|
| P0 | 79 |
| Contingency (18%) | 14 |
| Slack / start of P1 (P1-1 benchmark first) | 3 |
| Submission: video 6, Devpost text + Kiro write-up 5, README screenshots 2, checklist + upload 1, buffer 2 | 16 |

Expectation: **P1-1 and P1-2 fit only if P0 lands early.** Kiro speed-ups are possible but not assumed.

### Scenarios B and C: **P0-Lite** (itemised; this replaces a "cuts" list that did not add up)

| Item | Hours |
|---|---|
| Foundation: repo, license, `/.kiro`, 3 steering files, 2 specs | 3 |
| Parser: both syntaxes, positions, opaque nodes | 5 |
| Simulator: `state` (+`for`), `numeric_state` crossing (no `for`), conditions `state`/`numeric_state`, actions on light/input_boolean, `delay`, `single`/`restart`, cascade bound | 9 |
| Environment model: lux only | 3 |
| EARS: 2 patterns (stability, WHILE) + monitors | 3 |
| Explorer: seed, shrinking (no local-minimality check) | 5 |
| Causal annotation | 2 |
| Fix templates: restart + hysteresis + re-verify | 3 |
| UI: workspace, findings, timeline + causal list, simple SVG rooms, Séance as a colour theme only | 7 |
| Sample houses (Hollow + Quiet) | 2 |
| HA agreement: 2 scenarios (S1, S2) | 4 |
| Deploy + README | 2 |
| **P0-Lite total** | **48 h** |

- **Scenario B:** 48 h build + 4 h contingency (**only 8%**, below the 15% target) + 14 h submission = 66 h. **High risk.** Any slip lands on the demo.
- **Scenario C (solo, 42 h build):** **cannot deliver P0-Lite.** Recommendation: add a teammate (rules allow teams of up to 3), or cut HA agreement to 1 scenario and accept a visibly weaker credibility story.

## 6. Day-level allocation, Scenario A (two owners)

| Owner A: engine and validation | Owner B: UI, fixtures, presentation |
|---|---|
| P0-02, 03, 04, 06, 08, 12 (≈42 h) | P0-01 (shared), 05, 07, 09, 10, 11, 13, 14 (≈37 h) |

Integration points that need synchronous work are in `08`.

## 7. Frontend execution plan

The frontend is deliberately split so polish does not hide missing engine behaviour:

| Phase | Spec | What is built | Hard gate |
|---|---|---|---|
| M8a | `.kiro/specs/ui-shell` | React + Vite + Tailwind token system, landing, responsive workspace, textarea editors, real parser diagnostics, sample/file ingestion, honest run states, findings, coverage, assumptions, themes, persistence, CSP and browser test harness | Production build has no mocks; keyboard, axe, reduced-motion, viewport, CSP and no-network checks pass |
| M8b | `.kiro/specs/haunted-twin-ui` | Versioned worker protocol, real investigation adapter, trace projection, SVG floorplan, causal replay, timeline, fix/re-verification drawer, Markdown/YAML/JSON export, URL-fragment share links | A real `InvestigationResult` can be selected, replayed, explained in text, bounded re-verified where connected, and exported |

Tailwind is pinned as an implementation dependency through `@tailwindcss/vite`. Its semantic utilities consume the existing token table; it does not replace the design system or allow user data into class names. M8a uses the simpler textarea editor and M8b may lazy-load CodeMirror only after the shell gate. No performance figure is considered a result until a reproducible benchmark produces it.
