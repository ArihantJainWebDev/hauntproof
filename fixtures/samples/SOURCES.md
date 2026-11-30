# Ghost provenance — Sample Houses

All threads were opened and read during the sample-houses tasks (task 6.1), using the canonical page and its Discourse JSON form. Dates are the post date (UTC) and the date the page was opened and checked. Content is paraphrased; at most 30 consecutive words are quoted from any one thread.

## Lux_Loop_Ghost (poltergeist)

| URL | Title on page | Post date | Opened and checked | Verdict | Paraphrase |
|---|---|---|---|---|---|
| https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267 | I turn on the lights when the luminance / lux is low but then | 2023-11-02 (post 1 by VPC; hysteresis reply is post 2 by brooksben11, same day) | 2026-11-30 | matches | The poster turns lights on at low lux, the bulbs then raise the lux reading enough to turn them off again in what they call a "flashing light automation", and a reply sets the off threshold above what the lights alone can reach. |

## Premature_Off_Ghost (phantom)

| URL | Title on page | Post date | Opened and checked | Verdict | Paraphrase |
|---|---|---|---|---|---|
| https://community.home-assistant.io/t/automation-modes-solved/308361 | Automation Modes [Solved] | 2021-05-16 (post 1 by PanMat; matching reply is post 2 by rccoleman, same day) | 2026-11-30 | matches | For a motion light with a 30-second off delay in `single` mode, post 2 explains that new motion during the delay does not stop the light from turning off, and recommends `mode: restart` or a two-trigger motion on / motion off pattern. |
| https://community.home-assistant.io/t/trying-to-create-an-automation-with-three-motion-sensors/697980/55 | Trying to create an automation with three Motion sensors | 2024-03-03 (post 55 by FriedCheese; thread started 2024-03-02) | 2026-11-30 | matches | Post 55 walks through a `single` mode motion light with a 5-minute `delay`, showing that motion two minutes in starts no new run, "So the light will still turn off after the last three minutes of the delay are finished", and recommends separate motion-active and motion-inactive triggers. |

Both Premature_Off_Ghost threads describe a new motion `on` during the delay being ignored in `single` mode. Neither thread discusses a sensor that stays `on` with no new transition. The claim that `mode: restart` alone does not fix a held motion sensor (because a held sensor makes no new `on` transition) is Hauntproof's own reasoning; these threads do not state it.

## Candidate threads from docs/planning/SOURCES.md §4 that were opened (Req 11.5)

| URL | Title on page | Post date | Opened and checked | Verdict | Paraphrase |
|---|---|---|---|---|---|
| https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267 | I turn on the lights when the luminance / lux is low but then | 2023-11-02 | 2026-11-30 | matches | Listed above as the Lux_Loop_Ghost provenance. |
| https://community.home-assistant.io/t/motion-sensor-and-too-high-lux-after-light-got-on-and-off/125452 | Motion sensor and too high lux after light got on and off | 2019-07-08 (post 1 by enigma2k) | 2026-11-30 | related, different mechanism | After the light turns off, the motion sensor keeps reporting the old high lux for minutes, so new motion does not turn the light back on; this is a stale reading blocking "on", not an on/off loop (verdict based on the first 20 of 54 posts). |
| https://community.home-assistant.io/t/how-to-stop-a-motion-feedback-loop-triggering-a-light-when-its-turned-off/437217 | How to stop a motion feedback loop triggering a light when its turned off | 2022-07-06 (post 1 by alexhyde) | 2026-11-30 | related, different mechanism | A motion sensor built into the light fires when the light turns off and turns it back on in a loop, so the feedback goes through a motion sensor rather than a lux sensor. |
| https://community.home-assistant.io/t/help-solution-for-unstable-morning-light-sensor-automation-trigger/757182 | Help solution for unstable morning light sensor automation trigger | 2024-08-07 (post 1 by caohuongls) | 2026-11-30 | related, different mechanism | Morning daylight briefly dips below a 200 lx condition so motion turns the light on; the cause is fluctuating daylight, not the light's own output. |

## Quiet House threshold note

The margin of 50 lx in the Quiet House hysteresis threshold (600 lx day ambient + 350 lx own light + 50 lx margin = 1000 lx) is a chosen number, not a measurement; under Env_Defaults the Quiet House `bright-light-off` cannot fire while ambient is at most 600 lx (Req 8.4).
