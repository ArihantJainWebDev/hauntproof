# 10: Go / No-Go Decision

## Decision: **CONDITIONAL GO**

Hauntproof v2 is technically sound. Its core is demonstrable, and its claims can be validated against an external oracle (real Home Assistant) within the hackathon.

The problem pattern (lux sensors reacting to their own lights) is documented in real community threads. The fixes users report there (hysteresis, `for:`) are exactly the ones the fix engine will offer and verify.

**It is not a plain GO:**
1. The available person-hours are unknown.
2. The minimum product fits only Scenario A (about 96 build hours), with 18% contingency.
3. Two technical assumptions must be proven early:
   - real Home Assistant reproduces the lux loop through the planned harness;
   - the simulator's cascade-ordering assumption holds.

**It is not NO-GO:**
- No fundamental issue was found.
- Every identified weakness has a mitigation, or an honest disclosure path.

## Conditions (all must be met; owners and deadlines in IST)

| # | Condition | Deadline | If not met |
|---|---|---|---|
| **C1** | **Every team member requests Kiro credits** (Credits tab on kiroween.devpost.com) | **Tonight.** Hard cut-off Wed 2 Dec 01:30 IST (Tue 12:00 PT). | Build on the free tier; prioritise credits for specs and PBT |
| **C2** | The team **confirms its capacity scenario** (A / B / C) and names owners A and B | Tonight, first hour | Default to **P0-Lite** (`04` §5) |
| **C3** | **Repo hygiene from the first commit**: public GitHub repo, OSI license detected in About, `/.kiro` committed and not ignored, guard hook active | Tonight (M0) | No further work until fixed (risk of disqualification) |
| **C4** | **Gate G1**: real HA in Docker reproduces the S1 lux loop through the sensor-reporter harness, and the parser handles the Hollow House | End of Sun 29 | Record the actual HA behaviour. Re-design S1 to match reality. If HA cannot exhibit the loop at all, re-base the demo on the timing ghost and keep lux as a modelled-only finding with that limitation disclosed. |
| **C5** | **Gate G2**: the simulator passes the S2/S3 semantics fixtures, and the environment counterfactual test (MWP-5b) holds | End of Mon 30 | Freeze all P1. Both owners work on the engine until it passes. |
| **C6** | **Kiro feature verification in the IDE**: which PBT library the Correctness feature uses for TypeScript; the exact hook trigger strings (create via UI); spec folder layout | End of Sun 29 | Adjust `06`. Never claim an unverified feature in the write-up. |
| **C7** | **Claims freeze**: `02` §8 claims policy and the `limitations.md` steering file are committed. The benchmark protocol is pre-registered before any benchmark run. | Before M9 / P1-1 | No benchmark numbers are published |
| **C8** | **Gate G4 (P0 feature freeze)**: the deployed build passes all MWP acceptance tests | End of Wed 2 | Cut the remaining P0 visual polish first (Séance becomes a theme only), never the engine or the validation. If MWP-6/7/10 fail, ship the engine's honest state and narrow the video claims. |
| **C9** | No release-blocking condition (`07` §5) is open at submission | Fri 4, 23:30 IST | Fix it or remove the affected claim. Do not submit misleading material. |

## What is authorised once the conditions are accepted

- **M0 → M10** per `08`, with P1 work only after G4.
- **Out of scope until explicitly re-approved:**
  - Kiro Crew companion
  - LLM features of any kind in the product
  - Live HA connection
  - History import
  - 3D

## What this decision does NOT claim

- That the project will win, or will score 10/10. The honest ceiling is about 8.9; the realistic plan lands at 7.5–8.3 (`09`).
- That the simulator matches Home Assistant beyond the scenarios that will actually be tested.
- That any validation or benchmark result exists yet. **None has been run.**

## Implementation hold

Per your instruction, **no code will be written, no packages installed and no repository created until you explicitly authorise implementation.** On authorisation, work starts with:
1. M0
2. C1–C3 in parallel
