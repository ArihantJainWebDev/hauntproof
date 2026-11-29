# 09: Judge Scorecard (official Kiroween 2026 rubric)

## Basis

The rubric is the official one, re-verified today: Stage One pass/fail, then five criteria at 20% each, scored out of 10.

All scores below are **projections of the planned product**. Nothing has been built yet.

| Column | Assumes |
|---|---|
| **P0** | Every MWP acceptance test passes |
| **P0+P1** | P1-1 to P1-4 also ship, with honest results |

## 1. Stage One

| Check | Projection |
|---|---|
| "Reasonably fits the theme" | **Pass.** Six load-bearing parts, with an automated counterfactual for the environment model. |
| "Reasonably applies the required tools" | **Pass**, provided `/.kiro` holds real specs, steering, hooks and agents. |

## 2. Scorecard

| Criterion | P0 | P0+P1 | Max achievable in this hackathon | Evidence required | Main weaknesses | Conditions for 10/10 |
|---|---|---|---|---|---|---|
| **Potential Impact** | 6.5 | 7.5 | **≈8** | Forum-sourced ghost patterns; a real-user trial (P1-3) with users finding issues in their *own* configs | Hobbyist audience. Most harm is annoyance. No demonstrated adoption. | Real users report real ghosts in their own homes, the claim is generalised credibly to other trigger-action platforms, and the safety relevance is evidenced. **Not achievable in 6 days.** |
| **Technological Implementation (Kiro)** | 8 | 8.5 | **≈9.5** | Specs incl. a design-first spec; PBT properties with real failures caught; hooks with firing counts; steering A/B result; auditor agent; ha-mcp; honest IDE vs CLI comparison | Crew and Powers unused. PBT library unverified. Risk of looking performative. | All of the above, with quantified journal evidence and at least one bugfix spec triggered by a PBT or HA-agreement failure |
| **Design** | 7.5 | 8.5 | **≈9** | Complete workflow; causal replay; empty, error and loading states; accessibility pass; responsive layout | Desktop-first. The editor experience on mobile is weak. | Before/after replay, a flawless keyboard and screen-reader path, and a 5-second comprehension test passed by non-HA users |
| **Innovation/Idea** | 7.5 | 8 | **≈8.5** | Related-work section; counterfactual demo; benchmark | The technique is established in research (model checking of trigger-action rules; SHACR 2026) | **A 10 is not honestly achievable.** The novelty is in the combination and the audience, not a new technique. |
| **Presentation** | 8 | 9 | **≈9.5** | Video: ghost on screen in the first 10 s, a 20-second plain explanation, live replay, a fix that *fails* (`for:`) and then one that works, HA agreement split screen, Kiro on screen | Risk of cramming too much in; HA unfamiliarity among judges | Tight script; rehearsed takes; external viewers test it for comprehension |
| **Average** | **7.5** | **8.3** | **≈8.9** | n/a | n/a | n/a |

### Honest statement

**A 10/10 overall is not justified, and no plan executed in six days can justify it.**

- Potential Impact needs adoption evidence that cannot exist yet.
- Innovation is capped because the underlying technique is published research.

A realistic excellent outcome is about 8.3–8.9. That would make Hauntproof a strong Best Frankenstein contender. An overall top-3 placing is possible but uncertain.

## 3. Three judges

### Innovation Judge (Frankenstein specialist)

**Impressed by:**
- The environment model as a hidden wire between rules, proven by the counterfactual: "turn the room physics off and the ghost vanishes."
- EARS used for houses.
- The `for:` "fix" that the tool honestly reports as still haunted.

**Reasons to reject:**
1. "Model checking smart-home rules is old. SHACR did environment-mediated conflicts in 2026."
2. "A verifier plus a simulator is a classic pairing. Where is the 'seemingly incompatible'?"
3. "Only one environment channel (lux) in P0."

**Score:** Innovation 7.5–8.

### Technical Judge

**Impressed by:**
- Determinism and replayable seeds.
- The local-minimality check.
- Agreement with real HA, including a disclosed disagreement if one occurs.
- Honest coverage reporting.
- Opaque nodes for unsupported constructs.
- No network at runtime.

**Reasons to reject:**
1. "Three agreement scenarios is thin."
2. "Your supported subset excludes templates, `choose` and time triggers, so coverage on my config is low."
3. "The cascade ordering assumption (A-ORD) is validated only on simple cases."
4. "Environment parameters are invented."

**Score:** Tech 8–8.5.

### Product Judge

**Impressed by:**
- Instant comprehension of the flicker loop.
- Polished Séance/Daylight modes.
- Plain-English bounds.
- Export of patched YAML.

**Reasons to reject:**
1. "I don't own Home Assistant."
2. "Will people write EARS sentences?"
3. "The main harm is annoyance."
4. "There is no path to keep using it after today (no history import, no CLI)."

**Score:** Impact 6.5–7.5, Design 8–8.5, Presentation 8.5–9.

## 4. Prioritised improvement list (highest expected score gain per hour)

| # | Improvement | Criterion | Gain | Cost |
|---|---|---|---|---|
| 1 | **Real-user trial** (P1-3). Even 2–3 real users who find a ghost in their own config change the Impact story. Report only what happens. | Impact | +0.5–1.0 | 3 h + calendar time |
| 2 | **Pre-registered benchmark** (P1-1), reported honestly | Innovation, Impact | +0.3–0.5 | 5 h |
| 3 | **Before/after replay** of the same command sequence (P1-2) | Presentation, Design | +0.3–0.5 | 3 h |
| 4 | Show the **failed `for:` fix** in the video (it is already in P0) | Presentation, Tech credibility | +0.3 | 0 h (script) |
| 5 | **Counterfactual toggle** in the UI ("room physics off") as a visible switch, backed by the automated test | Innovation | +0.3 | 1 h (inside P0-10) |
| 6 | Pre-filled **EARS templates** with entity autocomplete, so nobody has to "write EARS" from scratch | Impact, Design | +0.3 | Inside P0-09 |
| 7 | S4/S5 agreement scenarios | Tech | +0.2 | 3 h |
| 8 | Journal-backed Kiro numbers plus the steering A/B result | Tech | +0.3 | Ongoing, about 1 h |
| 9 | Generalisation slide (10 s): "the same failure exists in any trigger-action system: buildings, IFTTT, Zapier." Assert it only as a direction, not a feature. | Impact | +0.2 | 0 h |
| 10 | Temperature channel (P1-5) | Innovation | +0.2 | 4 h |

## 5. Three-minute demo script (target 2:50, real footage only)

| Time | Beat | On screen |
|---|---|---|
| 0:00–0:10 | **Hook** | Séance mode. The living-room light flips 4 times. Finding card: "⟲ Poltergeist: light.living flips 4× in 10 min". |
| 0:10–0:30 | **Problem, in plain words** | The 20-second explanation from `02` §1, over the causal chain. Then 2 anonymised forum thread titles about lux sensors switching off their own lights. |
| 0:30–0:50 | **The chimera** | Six labelled parts light up on the architecture diagram. Then toggle "room physics off": the ghost disappears. Toggle it back on: the ghost returns. |
| 0:50–1:35 | **Live investigation** | Load the Hollow House. Show the 3-line EARS house spec. Hold a séance; the worker counters run. Two findings appear. Replay the lux loop step by step, with "why" rows and the minimal badge. Second ghost: the hall light switches off while motion is still on (`single` mode). |
| 1:35–2:05 | **Fixes, including one that fails** | Apply `for:` stabilisation, re-run: "✖ Ghost persists: slower loop". Apply hysteresis (threshold computed from the modelled light contribution), re-run: "✅ No violation in 300 sequences ≤20 events under stated assumptions". P1: before/after split screen. |
| 2:05–2:25 | **Evidence** | HA agreement: real Home Assistant trace next to the Hauntproof trace for S1 (only if it agreed; otherwise show the disclosed disagreement). P1: benchmark table. |
| 2:25–2:45 | **Kiro** | A house spec in EARS next to the project's own `.kiro/specs/.../requirements.md`. A PBT failure with its shrunk input. The golden hook firing on save. The auditor agent's review comment. |
| 2:45–2:50 | **Close** | "Traces tell you what happened. Hauntproof finds what *can* happen, between your automations." URL + repo. |

**Backup:** the deployed app has no external runtime dependencies. If live capture fails, use pre-recorded clips of the same real runs (seeded, so they are reproducible).
