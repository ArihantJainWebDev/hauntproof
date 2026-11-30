# 08: Implementation Roadmap (Scenario A: 2 people, about 96 build hours)

**Owners:**
- **A** is the engine and validation lead.
- **B** is the UI, fixtures and presentation lead.

**Times:** all dates are in IST, with the PT deadline shown where it matters. Hard deadline: **Sat 5 Dec 03:30 IST** (Fri 4 Dec 14:00 PT). Internal submit target: **Fri 4 Dec 23:30 IST** (10:00 PT).

For scenarios B and C, use P0-Lite (`04` §5) with the same milestone order.

## 1. Milestones

| M | Name | Owner | Hours | Depends on | Deliverables | Acceptance criteria | Tests | Exit condition |
|---|---|---|---|---|---|---|---|---|
| **M0** | Repository and architecture foundation | A+B | 4 | none | Public GitHub repo; license (detected in About); pnpm workspace (`packages/engine`, `apps/web`, `validation`, `bench`); CI; `/.kiro/steering/*` (7 files, including frontend engineering); spec drafts for `ingest-and-ir` and `temporal-simulator`; **frozen shared types**: `IR`, `TraceStep`, `Finding`, `Counterexample`, `FixResult` | CI green on an empty test; `.kiro` not ignored; types reviewed by both owners | n/a | Types merged. Both owners can work independently. |
| **M1** | Parser and IR | A | 6 | M0 | `parse()` covering both syntaxes, tag stubs, positions, opaque nodes, coverage | MWP-1, MWP-2 | PB-1, PB-2; unit tests | Hollow House parses; coverage panel data correct |
| **M2** | Temporal simulator | A | 13 | M1 | Event queue, event-jump clock, `state`/`numeric_state` (+`for`), conditions, actions, `delay`, `single`/`restart`, cascade bound | MWP-4 | PB-3 to PB-8; semantics fixtures S2/S3 (simulated) | Fixtures pass; determinism property holds for 1,000 runs |
| **M3** | Physical environment model | A | 4 | M2 | Lux per area, contributions, report interval, deadband, assumptions object | MWP-5 (a, b) | Counterfactual test | Lux loop appears only with env enabled |
| **M4** | Property-based exploration | A | 7 | M2, M3, M5 (monitor API) | Explorer with budget/timeout, seed and path, shrinking, local-minimality | MWP-6, MWP-7 | PB-9, PB-11 | Hollow: both P0 ghosts found within 10 s. Quiet: 0. |
| **M5** | EARS specification engine | B | 6 | M0 (types) | Tokenizer, parser (3 patterns), monitors, oscillation monitor, error messages | MWP-3 | PB-12; parse/print round-trip | Spec examples from `02` §6 parse and monitor correctly on handmade timelines |
| **M6** | Ghost detection and counterexamples | B (annotation) + A (integration) | 4 | M4 | Causal annotation: matched trigger, condition results, env link | MWP-8 (data part) | Unit tests on annotated fixture traces | Each step in the S1 trace has "why" data |
| **M7** | Fix generation and re-verification | A | 5 | M4, M3 | Templates: restart, hysteresis, `for:`; re-verify; bound statement; regression detection | MWP-9, MWP-10 incl. **10c** | PB-13 | `for:`-only lux fix reported as persisting; hysteresis fix verified within the bound |
| **M8a** | Web shell and design system | B | 8 | M0 types, M1 parser contract, M5 spec-service seam | Tailwind token system, landing, responsive workspace, textarea editors, diagnostics, sample/file ingestion, honest run states, findings, coverage, assumptions, themes, persistence, CSP and frontend test harness | `.kiro/specs/ui-shell` acceptance; axe, keyboard, reduced-motion, viewport, no-network and production-mock gates | Polished shell works with real parser and honest unavailable production state; no fake replay or findings |
| **M8b** | Haunted twin and real-engine workflow | B | 9 | M8a, M4 exploration, M6 causal annotation, M7 fixes | Worker protocol, SVG floorplan, trace projection, causal replay, timeline scrubber, fix/re-verify drawer, export and share fragment | `.kiro/specs/haunted-twin-ui` acceptance; full deployed workflow, axe and replay tests | YAML + EARS → worker → ghost → minimal replay → bounded re-verify → export; no control is shown as working until its service is connected |
| **M9** | External validation | B (Docker HA + driver, 4 h) + A (scenario configs + comparison, 3 h) | 7 | M2, M3 | `validation/` harness; S1–S3 results; `REPORT.md` with traces | `07` §3 records complete for S1–S3 | Re-run 3× | Agreement or disclosed disagreement for each scenario |
| **M10** | Deployment and submission | A+B | 5 build (P0-13, P0-14) + 16 submission | All | Deployed static site with CSP; README; golden + e2e; video; Devpost text; Kiro write-up | Release checklist (`07` §6) | Smoke test in incognito | **Submitted by Fri 23:30 IST** |
| P1 | Benchmark, before/after replay, real-user trial, S4/S5 | A / B | 5 / 3 / 3 / 3 | P0 done | `bench/RESULTS.md`, compare view, trial notes | `07` §4 | n/a | Only if the gates were met on time |

**Totals:** M0–M10 build = 4+6+13+4+7+6+4+5+8+9+7+5 = **78 h**. The remaining 3 h of P0 (sample houses P0-11) go to B within M5/M8a time. **Grand total: 81 h**, plus 15 h contingency. These are planning estimates, not measured outputs.

## 2. Dependency graph

```mermaid
flowchart LR
  M0[M0 Foundation<br/>+ frozen types] --> M1[M1 Parser/IR]
  M0 --> M5[M5 EARS engine]
  M0 --> M8a[M8a UI shell<br/>on mock traces]
  M1 --> M2[M2 Temporal simulator]
  M2 --> M3[M3 Environment model]
  M2 --> M9a[M9a HA Docker + driver]
  M3 --> M4[M4 Exploration]
  M5 --> M4
  M4 --> M6[M6 Causal annotation]
  M4 --> M7[M7 Fix + re-verify]
  M3 --> M7
  M6 --> M8b[M8b Twin + replay<br/>on real engine]
  M7 --> M8b
  M8a --> M8b
  M3 --> M9b[M9b S1–S3 agreement]
  M9a --> M9b
  M8b --> M10[M10 Deploy + submit]
  M9b --> M10
  M4 -.P1.-> B1[P1-1 Benchmark]
  M7 -.P1.-> B2[P1-2 Before/after]
  M10 -.P1.-> B3[P1-3 Real-user trial]
```

**Work that runs independently in parallel:**
- A: M1 → M2 → M3 → M4 → M7.
- B: M5, M8a (UI on mock `TraceStep` JSON), M9a (Docker HA and driver), sample houses.

**Integration points where both owners must sync:**
1. **Type freeze** (end of M0).
2. **Monitor API** (M5 → M4).
3. **Worker wiring**: engine to UI, at the start of M8b.
4. **Scenario parity**: identical environment parameters in HA and in Hauntproof (M9b).
5. **Release candidate** walkthrough.

## 3. Calendar with go/no-go gates (IST)

| Date | A | B | Gate at end of day |
|---|---|---|---|
| **Sat 28 (tonight)** | **Request Kiro credits.** M0 (shared); start M1 | **Request Kiro credits.** M0 (shared); start the HA Docker setup | Repo public, `.kiro` committed, types frozen |
| Sun 29 | M1 done; M2 core (state, numeric, single) | M9a: Docker HA running, S1 configured, **reproduces the lux loop in real HA**; M5 started | **G1:** the real-HA S1 loop is observed (if not, the S1 design changes; record why). Parser done. |
| Mon 30 | M2 (`for:`, `restart`, delay, cascade bound); M3 | M5 done; M8a UI shell on mocks; sample houses | **G2:** simulator passes S2/S3 fixtures; env counterfactual holds. If the env model fails, the Frankenstein core is at risk, so cut P1 entirely and focus here. |
| Tue 1 (credits close Wed 01:30 IST) | M4 explorer; M7 started | M6 annotation; M8b wiring begins | **G3:** engine end to end (YAML + spec → ghost → shrunk trace → fix → re-verify) passes MWP-6, 7, 9 and 10 in tests |
| Wed 2 | M7 done; M9b agreement S1–S3; golden and e2e | M8b twin, replay, fix drawer, export; accessibility pass; **deploy** | **G4 (feature freeze for P0):** deployed build passes all MWP tests. Only bugfixes after this. |
| Thu 3 | P1-1 benchmark (if G4 passed on time); README validation sections | Record video; P1-2 if time; screenshots | Video rough cut under 3:00; README complete |
| Fri 4 | Kiro write-up from the journal; final checks | Video final; Devpost form | **Submit by 23:30 IST** (10:00 PT). Hard deadline 03:30 IST Sat. |

## 4. Risk register

| # | Risk | Prob. | Impact | Mitigation | Fallback | Owner |
|---|---|---|---|---|---|---|
| R1 | Simulator semantics diverge from HA (ordering, `for:` re-entry) | M | **H** | Verified semantics in steering; auditor agent; S1–S3 agreement | Disclose the disagreement; narrow the claim to the scenarios that agree | A |
| R2 | Real-HA S1 loop behaves differently (e.g., HA debounces, or the reporter timing differs) | M | M | G1 on day 2; WebSocket capture | Re-parameterise and record the finding (it is evidence either way) | B |
| R3 | Explorer too slow or does not find the ghosts within budget | M | H | Targeted command generators (motion, ambient); event-jump clock; worker | Raise the budget; precompute sample reports (labelled "precomputed, re-run live") | A |
| R4 | Scope overrun | **H** | **H** | Gates G1–G4; P1 only after G4 | Drop to P0-Lite items | Both |
| R5 | Team capacity lower than Scenario A | M | H | Confirm in the first hour | P0-Lite plan | Both |
| R6 | Kiro credits arrive late or run out | M | M | Request tonight; command hooks cost no credits | Free tier; prioritise specs and PBT | Both |
| R7 | Kiro PBT does not support TypeScript/fast-check as assumed | L–M | M | Check on day 1 | Use the IDE PBT where it works; product tests stay on fast-check | A |
| R8 | Benchmark shows an LLM reviewer performs comparably | M | M | Pre-registration; honest reporting | Pitch shifts to "minimal replayable counterexamples + fix re-verification", which an LLM cannot provide, rather than detection rate | A |
| R9 | UI polish consumes engine time | M | H | Separate owners; UI built on mocks first | Séance as a theme only; simple floorplan | B |
| R10 | Disqualification technicalities | L | Critical | Release checklist; guard hook | n/a | Both |
| R11 | Overclaiming in video or README | M | H | Claims policy in steering (`limitations.md` auto-included) | Pre-submit claims review against `02` §8 | Both |
| R12 | Team unfamiliar with HA | M | M | 2 h of HA docs reading (A) on Sun; steering `ha-semantics.md` | Semantics-auditor agent | A |
| R13 | Hosting outage during judging (to 29 Jan) | L | M | Static hosting on two providers (primary + GitHub Pages mirror) | Video and local run instructions | B |
