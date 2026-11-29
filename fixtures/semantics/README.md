# Semantics fixtures

**Fixtures not yet written.** This is a placeholder. Source: `docs/planning/07_TESTING_AND_VALIDATION_PLAN.md` §3.2.

These scenarios are cross-checked between the Hauntproof simulator and real Home Assistant. No results exist yet.

| ID | Scenario | Priority |
|---|---|---|
| S1 | Lux feedback loop. A: motion on OR lux below 50 turns the light on (condition: motion on and lux < 50). B: lux above 300 turns the light off. | P0 |
| S2 | `single` vs `restart` motion light (motion on t0, off t3, on t7; `delay` 10 s) | P0 |
| S3 | `state` + `for:` reset (door open t0, close t3, open t4; `for: 5 s`) | P0 |
| S4 | `numeric_state` does not re-fire while on the same side of the threshold | P1 |
| S5 | `restart` with a failing condition does not restart the previous run | P1 |