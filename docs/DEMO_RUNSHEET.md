# Demo run sheet (3-minute video)

The script is `docs/planning/09_JUDGE_SCORECARD.md` §5. This sheet maps each beat to what the deployed build (https://dhruv-mishra-dm.github.io/hauntproof/) shows today, with the exact clicks, and flags beats that are not ready. Release blocker 7: the video must be under 3:00 and must not show anything that does not work as shown.

Status as of 1 Dec 2026, `main` after PR #25.

| Time | Beat | Ready? | What to record |
|---|---|---|---|
| 0:00–0:10 | Hook | Yes, with new wording | Landing in Séance. The hero case file plays the recorded lux loop: `light.living_room` flips 11 times in 20 s of simulated time. The script's caption ("flips 4× in 10 min") is out of date: the real finding is "Poltergeist on light.living_room", against the rule "FLIP MORE THAN 10 TIMES IN 1 minute". |
| 0:10–0:30 | Problem | Yes | Scroll to "Each rule reads fine on its own" (Rule A and Rule B side by side, shared entities marked), then the lux-loop explanation board. For the forum titles, use the two threads listed as Lux_Loop_Ghost and Premature_Off_Ghost provenance in `fixtures/samples/SOURCES.md` (both opened and read on 30 Nov). Show titles only, no usernames. |
| 0:30–0:50 | The chimera | Yes | Landing "Six parts that were never meant to meet": click part 3 (Room physics). Then in the workspace (Hollow House), switch **Room physics** off and hold a séance: one ghost (Phantom). Switch it on and hold a séance again: Phantom and Poltergeist. Both runs are real engine output (production e2e "room physics switch"). |
| 0:50–1:35 | Live investigation | Yes | Ctrl+K → "Investigate the Hollow House" (or the hero button). Show the 3-line `house.ears`. Hold a séance: 2 ghosts appear (the run takes well under a second, so the live counters only flash). Replay Ghost 02 (Poltergeist): press Play; it stops at step 49 of 1,205 with "11 flips in the last 60 s, 10 allowed". The causal rows show each trigger and the condition values it checked. Point at "Minimal counterexample". Then Ghost 01: the hall light turns off while motion is still on (`single` mode). |
| 1:35–2:05 | Fixes | Yes, once deployed | Ghost 02 (Poltergeist) → Fix. The tab lists the templates that do not apply (restart mode, turn off when motion clears) with the reason, then re-verifies the two that do. `for: stabilisation`: "Ghost persists"; press "Replay this counterexample" to show the light still flipping. Hysteresis band: "No violation in bound" over 1,200 sequences (seed 42 + 3 fresh seeds). Apply it, then Undo. Covered by the production e2e "real fix check on the Hollow House". Record only after the deploy smoke passes on the commit that connects fixes. |
| 2:05–2:25 | Evidence | **No: harness not run** | `validation/` has no results and the AI-reviewer benchmark has not run. Either cut this beat or show the README's validation table, which says "Not run yet". Do not show an agreement figure. |
| 2:25–2:45 | Kiro | Partly | Ready: an EARS house spec next to `.kiro/specs/house-spec-and-monitors/requirements.md`; a property failure with its shrunk input (the journal's M4 row: Property 12 caught a fast-check wrapper bug); the `verify-before-stop` hook running. **Not in the repo:** a "golden hook firing on save" (`.kiro/hooks` has only `engine-tests-on-save` and `verify-before-stop`) and an "auditor agent" (no `.kiro/agents/`). Show `engine-tests-on-save` instead, or create those first. |
| 2:45–2:50 | Close | Yes | Landing closing panel, URL and repo link. |

## Before recording

- Use the deployed build in a fresh Chrome profile, 1440×900 or 1920×1080, Séance theme.
- The deploy smoke must be green on the commit you record (Deploy workflow, `smoke` job: Chromium, Firefox and WebKit).
- Every number on screen must come from the app or the repo. The landing's fact strip is checked against the engine by `apps/web/test/landing.test.tsx`.
- Backup: the engine is seeded (seed 42), so a re-recorded take shows the same ghosts, steps and counts.
