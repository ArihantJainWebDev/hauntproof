# 05: Final Verdict

## OUTCOME B: MODIFY

The original recommendation **did not survive unchanged.**

- **As specified, it lost the blind competition.** It placed 3rd of 13 at 6.75, then dropped to 4th (6.68) once feasibility was adjusted for the realistic build hours.
  - **Last Out**, the care-home evacuation planner, beat it at 7.25.
  - **Flood Memory** also beat it.
- **Its core survives.** Verifying *interactions* between home-automation rules through simulated futures is still the strongest option. That holds only after a redesign that fixes four flaws:
  1. an overstated claim of originality,
  2. a decorative LLM inside the Frankenstein argument,
  3. a scope about 60% over the team's capacity,
  4. evidence that is circular, because the team writes both the bugs and the detector.
- **The redesigned version (Hauntproof v2) scores 7.65**, ahead of Last Out (7.25). On the official Kiroween rubric it scores 8.1 against Last Out's 8.0. That margin is narrow, and this verdict says so openly.

---

## Why the original lost

| Flaw | Evidence |
|---|---|
| Originality overclaimed | The SHACR paper (arXiv 2606.22312, Jun 2026) already covers environment-mediated and physical conflicts across Home Assistant and SmartThings rules, using a repair-and-validate loop. Automation Test Kit and ha-automation-backtest already cover dry runs and history replay for a single automation. The original competitive scan missed all of these. |
| Frankenstein argument inflated | The counterfactual test: remove the LLM and the product still works. The environment channel, which is the part that matters, was treated as one ghost type among five. |
| Not feasible as scoped | About 162 build hours plus 20 for submission, against about 100 available. Four major integrations. |
| Evidence circular | "5/5 planted ghosts found": the team writes both the bugs and the detector. |
| Weak demo lead | The door-unlock ghost is a missing condition that an LLM or a lint check also catches. It doesn't show the unique capability. |

## Why Last Out (the closest rival) did not win

Last Out has higher impact (8.5 vs 7) and an unforgettable demo. It loses on four points:

1. **No way to validate.** Every number it shows (how many minutes to clear a compartment) depends on assisted-movement parameters that cannot be checked against reality within 6 days.
   - Even professional tools are criticised on exactly this point: a Springer fire-engineering paper says most models handle individual movement, not staff and patient working together.
   - Hauntproof v2 has a **free, local oracle**: real Home Assistant running in Docker. Its simulator can be **shown** to agree with that oracle inside the hackathon.
2. **Life-safety liability.** A student tool that tells a care home "your night shift can evacuate in time" could cause harm if it is wrong. Expect judges to raise this.
3. **Weaker Frankenstein fit.** It is a domain simulator. The parts are unexpected together, but not technically incompatible (6.5 vs 8).
4. **Tone and domain mismatch.** Halloween theming would be inappropriate for a tool about deaths in care homes. UK fire regulation is also probably unfamiliar to the team [A].

**Switch condition:** choose Last Out instead if someone on the team has fire-safety or care-sector expertise, or real drill data to validate against.

## Why v2 is not just sunk cost

v2 wins because its weaknesses could be fixed by **removing** things. Last Out's weakness is structural and needs expertise the team doesn't have. That asymmetry decides the ranking. v2 also gained **new evidence the original never had**: published numbers showing that the obvious substitute, an LLM reviewing the configuration, performs poorly on exactly v2's target bug class.
- YAML-only Claude scored F1 0.59 (F1 combines how many real bugs were caught with how many reports were correct).
- SHACR's own recall on environment-mediated conflicts was 0.52 zero-shot.

---

## What changes from the original

| Keep | Remove | Redesign |
|---|---|---|
| Home Assistant automations as the "body" | **The LLM on the critical path.** No Bedrock in the core build. English-to-spec drafting becomes P1, with templates as the fallback. | **Lead the Frankenstein pitch with the environment channel.** Ghosts that pass *through the physical world* (light raises the lux sensor reading, which turns the light off, which re-triggers motion) are what LLMs and single-automation tools miss. |
| fast-check exploration, shrinking and seed replay | Kiro Crew companion (only if time remains on Thursday) | **A house spec written in EARS.** Users write rules in the same notation as Kiro specs, read by a deterministic parser. Example: `WHEN everyone IS not_home THE HOUSE SHALL keep lock.front_door locked`. |
| Temporal simulator (modes, `for:`, delays) | Breadth-first search for exhaustiveness, 3D, SARIF output, the 5th ghost (order-permutation "Doppelgänger") | **Fork your real day (P1).** Seed exploration from the user's recorded history (HA history export or REST API), then branch into futures. This answers the community's "test against recorded history" requests. |
| Digital twin with Daylight and Séance modes | LLM fix generation | **Deterministic fix templates** per ghost class (add a guard condition, add hysteresis, add a cooldown), each re-verified by the engine. |
| Ghost personas | "Proves your home is safe" language | **Evidence comes from outside the team:** (a) differential agreement with real HA in Docker on scripted scenarios, and (b) a reproducible benchmark against an LLM reviewer on the same interaction-bug set. |
| Kiro breadth: specs, property-based testing, hooks, steering, MCP, custom agents | Over-fragmented specs and steering that obscure the actual path | **Keep one steering file per concern and explicit M8a/M8b frontend specs** so the UI can be polished without pretending the engine is complete. |

### The improved version in one paragraph

**Hauntproof v2** reads a home's Home Assistant automations and a short **house spec** written in EARS, the notation Kiro uses for its own requirements. It simulates thousands of possible futures on Home Assistant's real timing semantics. A small physical-environment model connects lights to lux sensors and heaters to thermostats. When a rule interaction breaks the house spec (a flicker loop, a heater fighting a window, a door left unlocked), it shrinks the failure to the fewest steps that reproduce it, replays them on a haunted floorplan, and re-verifies a templated fix. It is validated against real Home Assistant and benchmarked against an LLM reviewer. It finds the ghosts that live **between** automations: the ones a single-automation test cannot see, and that LLM review is measurably bad at.

**Category:** Frankenstein.
**Classification:** an innovative combination of existing approaches. No first-of-its-kind claim.

Full blueprint: `06_FINAL_PROJECT_BLUEPRINT.md`.
