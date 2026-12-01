# Semantics fixtures

Source: `docs/planning/07_TESTING_AND_VALIDATION_PLAN.md` §3.2.

These scenarios are cross-checked between the Hauntproof simulator and real Home Assistant. No real-HA results exist yet. The only files here are Hauntproof golden traces for S2 and S3; S1, S4 and S5 have no fixtures yet.

| ID | Scenario | Priority |
|---|---|---|
| S1 | Lux feedback loop. A: motion on OR lux below 50 turns the light on (condition: motion on and lux < 50). B: lux above 300 turns the light off. | P0 |
| S2 | `single` vs `restart` motion light (motion on t0, off t3, on t7; `delay` 10 s) | P0 |
| S3 | `state` + `for:` reset (door open t0, close t3, open t4; `for: 5 s`) | P0 |
| S4 | `numeric_state` does not re-fire while on the same side of the threshold | P1 |
| S5 | `restart` with a failing condition does not restart the previous run | P1 |

## Golden traces

Each file is written only by `packages/engine/test/sim/golden.test.ts` from real simulator output (seed 42, same commands and layout as the fixture tests). Do not hand-edit them. Regenerate with:

```
UPDATE_GOLDEN=1 pnpm -F engine exec vitest --run test/sim/golden.test.ts
```

In PowerShell: `$env:UPDATE_GOLDEN='1'; pnpm -F engine exec vitest --run test/sim/golden.test.ts; Remove-Item env:UPDATE_GOLDEN`.

Without the flag, the test compares the current simulator output with the stored file.

The real-HA columns stay empty until M9, when the validation harness runs these scenarios against Home Assistant.

| File | Scenario | Label | Real-HA result | Real-HA verdict |
|---|---|---|---|---|
| `S2-single.trace.json` | S2, `mode: single` | Hauntproof output, not an HA result | [validation/REPORT.md](../../validation/REPORT.md) | agree |
| `S2-restart.trace.json` | S2, `mode: restart` | Hauntproof output, not an HA result | [validation/REPORT.md](../../validation/REPORT.md) | agree |
| `S3.trace.json` | S3 | Hauntproof output, not an HA result | [validation/REPORT.md](../../validation/REPORT.md) | agree |
