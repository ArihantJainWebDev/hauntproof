# Thread check (task 6.1 working notes)

Date checked for every thread: **2026-11-30**. Each thread was opened with a web fetch of the canonical page and of its Discourse JSON form (`https://community.home-assistant.io/t/<id>.json`, or `/t/697980/55.json` for the post-55 chunk). Titles, slugs and post dates below come from those responses (`title`, `slug`, `created_at`). Times are UTC.

Verdict wording: the first part is the task 6.1 verdict; the part in brackets is the Requirement 11.5 category for the Provenance_File.

## Lux_Loop_Ghost

| Field | Value |
|---|---|
| URL | https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267 |
| Title on page | I turn on the lights when the luminance / lux is low but then |
| Post date | 2023-11-02 (post 1 by VPC, 19:09 UTC); hysteresis reply is post 2 by brooksben11, same day 20:28 UTC |
| Date checked | 2026-11-30 |
| Verdict | Matches lux feedback loop [matches] |
| Paraphrase | The poster switches lights on at low lux, and the bulbs then push the lux reading high enough to switch them off again, producing what they call a "flashing light automation". A reply sets the "bright enough, lights off" threshold above what the lights alone can reach. |

Other details in the thread: post 6 says the indoor lux sensor "spikes when the bulbs come on"; post 7 suggests a condition so the light is not turned off while on; post 8 uses an outdoor lux sensor as the condition instead.

## Premature_Off_Ghost

| Field | Value |
|---|---|
| URL | https://community.home-assistant.io/t/automation-modes-solved/308361 |
| Title on page | Automation Modes [Solved] |
| Post date | 2021-05-16 (post 1 by PanMat, 02:18 UTC; matching reply is post 2 by rccoleman, 02:54 UTC) |
| Date checked | 2026-11-30 |
| Verdict | Matches single-mode motion light turning off while motion on [matches] |
| Paraphrase | The poster runs a motion light with a 30-second off delay in `single` mode and asks whether to use `restart`. Post 2 says that with a `delay:` you want `mode: restart`, because otherwise "the motion sensor turning on again during the delay won't prevent the automation from turning the light off", and offers a two-trigger pattern (motion on / motion off for a period) that works in `single` mode. |

Other details: post 3 (Taras) also recommends `restart` so the light stays on while there is motion. Post 4 reports a separate problem (the camera sees the light switching off as motion and loops); that is a different mechanism and not used as provenance.

| Field | Value |
|---|---|
| URL | https://community.home-assistant.io/t/trying-to-create-an-automation-with-three-motion-sensors/697980/55 |
| Title on page | Trying to create an automation with three Motion sensors |
| Post date | 2024-03-03 (post 55 by FriedCheese, 15:56 UTC; thread started 2024-03-02) |
| Date checked | 2026-11-30 |
| Verdict | Matches single-mode motion light turning off while motion on [matches] |
| Paraphrase | Post 55 walks through the user's motion-on, `delay` 5 min, light-off automation: if you leave and come back two minutes in, single mode will not start a new run because one is already running, "So the light will still turn off after the last three minutes of the delay are finished." It then recommends separate motion-active and motion-inactive (`for: 1 min`) triggers. |

Context: the automation discussed is the user's post 46 (`mode: single`, `light.turn_on`, `delay` 5 min, `light.turn_off`). Post 50 (aceindy) and post 53 (PeteRage) also say the mode should be `restart`.

Note for the design's phantom reasoning: both threads describe a *new* motion `on` during the delay being ignored in `single` mode. Neither thread discusses a sensor that stays `on` continuously with no new transition; that case (why `restart` alone does not fix a held sensor) is our own reasoning, not something these threads state.

## Other SOURCES.md §4 candidates

| URL | Title on page | Post date | Date checked | Verdict | Paraphrase |
|---|---|---|---|---|---|
| https://community.home-assistant.io/t/motion-sensor-and-too-high-lux-after-light-got-on-and-off/125452 | Motion sensor and too high lux after light got on and off | 2019-07-08 (post 1 by enigma2k) | 2026-11-30 | Does not match [related, different mechanism] | After the light switches off, the Hue motion sensor keeps reporting the old high lux (about 100) for minutes, so new motion does not turn the light back on; replies suggest forcing an update or storing the lux value while the light is off. This is a stale reading blocking "on", not an on/off loop. |
| https://community.home-assistant.io/t/how-to-stop-a-motion-feedback-loop-triggering-a-light-when-its-turned-off/437217 | How to stop a motion feedback loop triggering a light when its turned off | 2022-07-06 (post 1 by alexhyde) | 2026-11-30 | Does not match [related, different mechanism] | A PIR built into the light fires when the light turns off, turning it back on in a loop; replies suggest disabling the "on" automation around the off action or requiring the light to have been off for one second. The feedback goes through a motion sensor, not a lux sensor. |
| https://community.home-assistant.io/t/help-solution-for-unstable-morning-light-sensor-automation-trigger/757182 | Help solution for unstable morning light sensor automation trigger | 2024-08-07 (post 1 by caohuongls) | 2026-11-30 | Does not match [related, different mechanism] | Morning daylight briefly dips below the 200 lux condition, so motion turns the light on; replies suggest a `for:` on the `numeric_state` trigger or a low-pass filter sensor. The cause is fluctuating daylight, not the light's own output. |

Only the first 20 posts of 125452 (of 54) were in the fetched chunk; the verdict rests on the original post and the replies in that chunk.

## Summary

- Lux_Loop_Ghost: one verified thread (635267). "No verified thread found" does not apply.
- Premature_Off_Ghost: two verified threads (308361, 697980 post 55). "No verified thread found" does not apply.
- Candidates 125452, 437217, 757182: opened, related but different mechanisms; not provenance.
- All six results agree with the requirements' 2026-11-30 pre-check table (titles, post dates, verdicts).

Quotes above are each under 30 consecutive words. Content was rephrased for compliance with licensing restrictions.
