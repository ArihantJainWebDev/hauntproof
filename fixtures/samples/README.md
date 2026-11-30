# Sample houses: assumptions

Every number below is a chosen value or is derived from the environment defaults of 03 §3.3 (ambient dark 5 lx, dusk 80 lx, day 600 lx, report interval 2 s, deadband 5 lx). None is a measurement. The expected ghosts in expected.json are hand-derived expectations under D-1 with status "expected, not yet verified". The explorer (M4) is not built yet; the environment model (M3) was built after the expectations were written and is used only by the scripted smoke test. P0-13 checks the expectations later. This file makes no claim that a ghost is found or absent.

## Light contributions (layout.json, both houses)

All values are chosen assumptions. Only the living_room value enters an expectation.

| Light | Area | contributionLux | Used by an expectation? |
|---|---|---|---|
| light.living_room | living_room | 350 | yes (Hollow lux loop, Quiet threshold) |
| light.hallway | hallway | 300 | no |
| light.bedroom | bedroom | 200 | no |
| light.kitchen | kitchen | 300 | no |
| light.porch | front_porch | 150 | no |

## Lux thresholds

- Hollow House bright-light-off: above 300 lx (chosen). Reason: 5 lx dark ambient < 300 < 5 + 350 = 355 lx, so the light's own contribution crosses it.
- Hollow House dark-motion-light: below 50 lx (chosen), used as both trigger and condition. Reason: 50 > 5 lx dark ambient + 5 lx deadband.
- Quiet House dark-motion-light: below 50 lx (chosen), used only as a condition.
- Quiet House bright-light-off: above 1000 lx = 600 lx day ambient + 350 lx own light contribution + 50 lx margin. The 50 lx margin is a chosen number, not a measurement.
- The 1000 lx threshold is valid only while living_room has exactly one light, light.living_room with contributionLux 350 (600 + 350 = 950 < 1000). Adding a living-room light needs a threshold above 600 + the sum of all living-room contributions. A fixture test checks this.

## Durations

- Hollow House hallway-motion-light delay: 1 minute (chosen).
- Quiet House hallway-vacant-off clear time (for): 1 minute (chosen).
- living-room-vacant-off clear time (for), both houses: 2 minutes (chosen).
- Distractors, both houses, not used by an expectation: bedroom-vacant-off for 3 minutes, kitchen-vacant-off for 5 minutes, front-door-porch-light delay 2 minutes (all chosen).

## House spec values (house.ears, both houses)

- Stability: more than 10 flips in 1 minute (chosen).
- Invariant: 5 seconds tolerance (chosen).
- Response: 2 minutes deadline (chosen).

## Start states

The fixtures set no initial state and no starting lux value, and there is no initial-states.json. Start states are decided by M3 and the simulator domain defaults (R-26: light, switch, input_boolean and binary_sensor off; lock unlocked; person not_home; sensor unknown).

## Rules the expectations depend on

- Invariant: only a Counted_Bad_Interval counts, that is, the forbidden state must be entered by an automation write, a step with a cause (house-spec-and-monitors, D-5). A light.hallway off state entered by ManualToggle or present as an initial state does not count. The Quiet House expectation of 0 Invariant ghosts depends on this rule.
- Response: no window opens for a trigger already true at the start states (house-spec-and-monitors Req 15.2). With the R-26 default start states (person.* not_home, lock.front_door unlocked) the WHEN condition is already true at t=0, so no Response window opens at t=0 (D-7). A window opens only on a later false-to-true transition.
