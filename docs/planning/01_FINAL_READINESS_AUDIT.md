# 01: Final Readiness Audit: Hauntproof v2

_Prepared: Sat 28 Nov 2026, 21:20 IST (07:50 PT)._

**Scope.** A readiness review only. **No code, no packages, no repository.**

**Inputs read:**
- All 9 files in `KIRO_FRANKENSTEIN_RESEARCH/` and all 8 files in `KIRO_FRANKENSTEIN_INDEPENDENT_AUDIT/` (authored in this session; their exact text is in my working context).
- New primary-source checks made today, listed in `SOURCES.md`.

Neither previous research directory was modified.

**Labels:**
- **[V]** verified from a primary source today
- **[V-prev]** verified earlier in this session
- **[A]** assumption or estimate
- **[!]** contradiction or correction

---

## 1. Hackathon requirements, re-verified today

All items below were read today in the browser on kiroween.devpost.com (rules, overview, updates). Every row is [V].

| Requirement | Verified value |
|---|---|
| Edition | Kiroween 2026. Rules last updated 16 Nov 2026 (to add Australia). |
| **Submission deadline** | **Fri 4 Dec 2026, 2:00 pm PT** = 22:00 UTC = **Sat 5 Dec, 03:30 IST**. "No extensions will be granted." |
| Kiro credit request deadline | Tue 1 Dec 2026, 12:00 pm PT (Wed 2 Dec, 01:30 IST). Redeem by Fri 4 Dec. |
| Participants | 20,039 registered (overview page, today) |
| Updates since 26 Nov | None. The latest post is "How to make your project stand out from the graveyard" (2 days ago). |
| Category text | Frankenstein: "Stitch together a chimera of technologies into one app. Bring together seemingly incompatible elements to build something unexpectedly powerful." |
| Required build | A working software application built with Kiro (IDE, CLI, Web and/or Crew). "Insufficient use of Kiro will result in disqualification at the Judges' sole discretion." |
| Repository | Public **GitHub** repo containing all source, assets and instructions. Must be open source, with the license visible in the About section. `/.kiro` must be at the repo root and must **not** be gitignored. |
| Deployment | A URL to a functional application. If a login is needed, test credentials go in the form. Must be free for judges to use until judging ends (29 Jan 2027). |
| Video | "should be less than three (3) minutes". Public on YouTube. Must show the app functioning. No unlicensed music or trademarks. |
| Written requirements | A text description, plus a write-up on Kiro usage covering IDE/CLI/Web/Crew, custom agents, hooks, spec vs. vibe coding, steering, MCP, PBT and powers. |
| New-work rule | Built during the submission period. Any pre-existing code must be disclosed. |
| Judging | Stage One: pass/fail on theme fit and use of Kiro. Stage Two: **five equally weighted criteria of 20% each**: Potential Impact, Technological Implementation, Design, Innovation/Idea, Presentation. |
| Prizes relevant to us | Best Frankenstein $5,000. Overall $30k / $20k / $10k. Bonuses: Best Demo $1,000, Blog Post (2,000 credits), Social Blitz, Kiro Crew App $1,000, Student, Ghost of Kiroween Past. |

### [!] Contradiction in the mission brief

The brief says "the previously researched deadline was December 1, 2026, at 12:00 PM Pacific Time". **That is the credit-request deadline, not the submission deadline.** No previous report gave Dec 1 as the submission deadline. The **submission deadline is Fri 4 Dec, 2:00 pm PT** [V]. Both dates matter:

- **Credits:** each team member must request credits **before Tue 1 Dec 12:00 PT**.
- **Submission:** Fri 4 Dec 2:00 pm PT.

## 2. Actual remaining time

| | Value |
|---|---|
| Now | Sat 28 Nov, 07:50 PT / 21:20 IST |
| Deadline | Fri 4 Dec, 14:00 PT |
| **Wall-clock time remaining** | **≈150 h** (6 days 6 h) |
| Recommended internal submit time | Fri 4 Dec, 10:00 PT (23:30 IST), leaving a 4 h buffer → **≈146 h of usable wall clock** |

**Person-hours are not known.** I will not invent them. The previous "~100 person-hours" figure was an assumption. Three explicit scenarios, which the team must choose between in the first hour:

| Scenario | Assumption [A] | Person-hours total | Minus submission work (~16 h) | Build capacity |
|---|---|---|---|---|
| **A: two people, near full-time** | Tonight 3 h each; Sun–Thu 9 focused h/day each; Fri (IST) 8 h each | 2 × (3 + 45 + 8) = **112** | −16 | **≈96 h** |
| **B: two people, part-time** (classes or work) | Tonight 2 h; Sun–Thu 5 h/day; Fri 6 h | 2 × 33 = **66** | −14 | **≈52 h** |
| **C: one person, near full-time** | As A, solo | **56** | −14 | **≈42 h** |

**Consequence:**
- The audit's v2 estimate of about 107 build hours does **not** fit any scenario once 15–20% contingency is applied.
- Scope is reduced in `04`:
  - **P0 is about 81 h of build plus 15 h (18%) contingency, about 96 h in total.** That fills Scenario A; the frontend split gives no slack, so M8a must gate M8b rather than masking incomplete work.
  - Scenarios B and C get a defined **P0-Lite** of about 44 h of build plus contingency.

## 3. Contradictions between previous reports, and how they are resolved

| # | Contradiction | Resolution |
|---|---|---|
| C1 | The brief says the deadline is Dec 1. | Dec 1 is the credit deadline. Submission is Dec 4, 2pm PT [V]. |
| C2 | The audit (`02`/`06`) implied that **LLM reviewers** have **0.52 recall on environment-mediated conflicts**. | **Corrected after reading the SHACR tables [V].** 0.52 is **SHACR's own** zero-shot recall on the *semantic* (environment-mediated) class (Table XI). SHACR is an LLM + knowledge-graph method. The **YAML-only Claude Sonnet 4** baseline is reported only **overall**: F1 0.59 zero-shot, **0.72 with 3-shot**, 0.66 with 7-shot (Table XII). No per-class figure exists for YAML-only LLMs. **Correct claim:** *"Even a purpose-built LLM + knowledge-graph system recalled 52% of environment-mediated conflicts. A YAML-only LLM scored F1 0.59–0.72 overall."* |
| C3 | The audit treated SHACR's figures as clean. | The paper has internal inconsistencies [V]: 63 conflict scenarios vs. 38+31+19 = 88 instances (Table VII); physical count 19 vs. 26 instances implied in Table XI; micro-F1 0.78 (Table X) vs. 0.71 (Table XI); Gemini rows for Exp 1 and Exp 2 are identical. **Cite with these caveats.** |
| C4 | Earlier docs paired "Kiro PBT ↔ fast-check". | The Kiro Correctness docs **name no PBT library or language** [V]. **Verify in the IDE on day 1.** Hauntproof's *product* uses fast-check regardless. |
| C5 | Hook trigger names were written as display names ("File Save"). | Literal identifiers confirmed in the docs [V]: `PostFileSave` (example), `Stop` (agent stop, confirm example), `PreToolUse`, `PostToolUse`, `SessionStart`, `SessionEnd`, `SubagentStop`, `PreCompact`, `PostCompact`, `PermissionRequest`, `Manual`. Identifiers for File Create/Delete, Prompt Submit and Pre/Post Task Execution are **not documented**. **Create hooks through the IDE UI and commit the generated JSON.** |
| C6 | Specs folder path was "unverified". | `.kiro/specs/` [V]. tasks.md on-disk syntax is **undocumented**; keep whatever Kiro generates. |
| C7 | Audit `06` put all 4 modes, `sun` triggers, 4 ghost detectors, the HA agreement test and the LLM benchmark in P0 (~107 h). | Over capacity. **P0 now covers `single` + `restart` modes, `state`/`numeric_state` triggers, a generic EARS violation checker and an oscillation detector, and 3 HA scenarios. The benchmark moves to P1** (`04`). |
| C8 | The audit assumed automations triggered by another automation's actions run in a known order. | HA docs give **no ordering guarantee** for cascades [V, not stated]. The simulator adopts a documented FIFO assumption, and **HA agreement tests the assumption empirically**. |
| C9 | The planned harness used REST `POST /api/states` to inject events. | The docs say this "only changes what Home Assistant shows". Whether it fires automations is not stated [V]. **Drive scenarios through `input_boolean`/`input_number` service calls instead**, which genuinely change state. |
| C10 | The original `05` claimed `service:` → `action:` happened in HA 2024.8. | Still not independently verified. Only the 2024.10 plural keys and the `platform` → `trigger` rename are verified. The parser accepts both `service:` and `action:` either way. |
| C11 | ha-automation-backtest was cited as a competitor. | Seen once in a search snippet and not re-found [V-prev]. **Do not cite it in the submission** unless it is re-verified. |

## 4. Architecture audit: summary (details in `03`)

| Subsystem | Sound? | Key issue found | Decision |
|---|---|---|---|
| Parser | Yes | Must handle `!secret`, `!include`, `!input`, `!env_var` tags, both syntaxes, and keep source positions. | Subset + "opaque" nodes + diagnostics. **Never claim full HA compatibility.** |
| Temporal simulator | Yes, if scoped | `numeric_state` fires **only on crossing** [V]. The `for:` timer restarts when the state leaves and returns [V for lists; inferred for single]. Conditions are checked once [V]. Cascade order is undocumented. Zero-latency loops can spin forever. | P0 subset; **cascade bound** (a runaway is itself reported as a ghost); FIFO ordering assumption validated against HA. |
| Environment model | Yes | Without sensor latency or deadband, the lux loop is unrealistically instant. | Per-area lux = ambient + Σ light contributions, plus **sensor report interval and deadband** as explicit, configurable assumptions. |
| Exploration | Yes | It needs termination bounds and a deterministic simulator for replay. | fast-check `commands` + `modelRun`; fixed seed; `numRuns` and command-length bounds; shrinking. |
| EARS house spec | Yes | Free English would need an LLM. | Three deterministic EARS patterns (event-driven WHEN, state-driven WHILE, ubiquitous); clear parse errors. |
| Fix templates | Partly | The "add a `for:`" fix for the lux loop **only slows the loop** and does not remove it. A naive re-verification with a 60 s property would wrongly pass it. | Fix templates must be re-verified against **window-independent** properties. The UI states the bounds. The hysteresis fix uses the environment model to compute the light's own lux contribution (an emergent, Frankenstein capability). |
| Digital twin | Yes | It must explain causality, not decorate. | Causal-chain panel tied to the timeline; same-sequence before/after replay (P1). |

## 5. Readiness verdict (preview; final decision in `10`)

**CONDITIONAL GO.** The core is technically sound and demonstrable. The domain evidence is real: community threads describe lux sensors switching off their own lights, and the fixes users report are hysteresis and `for:`.

The conditions are: credits, a confirmed capacity scenario, day-1 and day-2 technical gates, pre-registered evidence, and verification of Kiro features in the IDE.

**A 10/10 is not currently justified on Potential Impact or Innovation.** See `09` for what is missing.
