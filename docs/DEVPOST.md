# Hauntproof — Devpost draft

## Tagline

Find the ghosts that live between your automations.

## Category and built with

- Category: Frankenstein
- Built with: Kiro
- Live: https://dhruv-mishra-dm.github.io/hauntproof/
- Repository: https://github.com/Dhruv-Mishra-dm/hauntproof
- Kiro write-up: `docs/KIRO_WRITEUP.md`
- Video (repo copy, 2:18): https://github.com/Dhruv-Mishra-dm/hauntproof/blob/main/docs/demo/hauntproof-demo.mp4 (Devpost needs a YouTube, Vimeo or Youku link: upload this file there and paste that URL into the form)

## Inspiration

A Home Assistant automation can look correct on its own and still fight another automation through the room. “If it is dark, turn the light on” and “if it is bright, turn the light off” never mention each other, but the light changes the lux sensor that both rules read. The result is a house that keeps flipping.

We wanted to investigate those interactions without connecting to somebody's home. Hauntproof plays out possible evenings, finds a short replayable sequence that breaks a house rule, and checks a proposed fix within a stated bound. It searches within a stated bound; a "no ghosts found" result describes that bound, not the house.

## What it does

Hauntproof takes Home Assistant automation YAML, a short house specification in three EARS patterns, and a room layout. It simulates Home Assistant timing semantics together with a physical lux model, then explores seeded environment command sequences.

When it finds a violation, it returns a replayable counterexample with the seed and path, a local-minimality check, and a causal explanation for each step. The web app shows the evidence on an SVG floorplan and timeline, exports reports and patched YAML, and re-verifies fix templates by replaying the original counterexample and running fresh seeds.

The default search is 300 event sequences of up to 20 environment commands, with an 8 s timeout and a 24 simulated-hour horizon per run. “No ghosts found” always carries that bound.

## How we built it

Six load-bearing parts are stitched together:

1. A YAML parser with legacy/modern normalisation, source positions, explicit opaque nodes, and coverage reporting.
2. A deterministic temporal simulator with an event-jump clock, `single`/`restart` modes, `for:`, fixed delays, and a same-instant cascade bound.
3. A room environment model: ambient lux plus light contributions, delayed sensor reports, and a deadband.
4. A seeded fast-check explorer with shrinking and a local-minimality check.
5. A hand-written EARS tokenizer, parser, and online monitors for flip-count, state-driven, and response rules.
6. A React haunted-twin replay with a synchronised causal chain, timeline, fix templates, bounded re-verification, and exports.

The engine is pure TypeScript and runs in a Web Worker. The deployed app is static, has no backend, and makes no runtime network calls after loading. React, Vite, Tailwind CSS, Base UI, Vitest, and Playwright make up the web toolchain; exact versions are pinned in the repository.

Kiro supplied the working method: requirements/design/tasks specs, steering files for HA semantics and claims, command hooks, property-based tests, and a read-only semantics-auditor agent. Two bugfix specs started from auditor findings, each with failing tests first, a preservation baseline and new properties: zero durations, and trigger keys the parser ignored.

## Challenges

- Home Assistant documents no cascade ordering. We made the ordering assumptions explicit instead of hiding them.
- Real-HA agreement caught a readiness problem in our driver: HA answered before the automation domain had loaded. The failed run is kept in the record.
- The environment model is load-bearing. Turning room physics off removes the lux-loop finding; turning it back on restores it.
- A long lux-loop trace has 1,205 steps, so the causal list needed bounded rendering and a direct jump to the violation.
- The browser CSP required removing framework-injected inline styles and configuring the parser to avoid runtime code generation.

## Accomplishments

- The final agreement report records agreement with real Home Assistant on the four scenarios we tested: S1, S2-single, S2-restart, and S3. Each has three completed runs on HA 2026.11.3, with every compared change within ±1 s. S1 run 1 failed before the readiness fix and remains in the repository as a failed record.
- On the Hollow House at seed 42 and the default budget, the engine finds the planted lux-loop poltergeist and the `single`-mode hallway phantom. Both counterexamples are locally minimal. The Quiet House produces zero findings in the same budget. These are Hauntproof output, not Home Assistant results.
- The `for:`-only lux fix is reported as “Ghost persists”. Hysteresis and the motion-clear fix report no violation in their stated bounds; this is not a general proof.
- `pnpm verify` passes with 2,422 engine tests, 317 web tests, 355 validation tests, and 13 guard tests. The golden suite passes 51/51.
- The production app passes keyboard, axe, reduced-motion, responsive-viewport, CSP, and no-runtime-network checks. The deployed suite passes in Chromium, Firefox, and WebKit in CI.
- On the recorded 2 Dec 2026 benchmark, five fresh-context runs produced a median 282 ms on the local production build and 432 ms on the deployed site on an i5-11300H with 7 GiB RAM. Raw runs are in `docs/perf/`; these are measurements of that machine, not a general guarantee.

## What we learned

A bounded “no violation found” result is more useful than an impressive claim that the evidence cannot support. The environment model, the semantics assumptions, and the failed `for:` fix all make the product more honest.

The semantics auditor also taught us to treat zero as a real boundary: Home Assistant treats `delay: 0` and `for: 0` as no wait. We changed the simulator and preserved 300 seeded houses as a before/after digest to check that non-zero behaviour did not move.

## What's next

- Run more real-HA scenarios, including additional `for:` variants and disclosed disagreements.
- Add `choose`/`if`, time conditions, and more trigger types only with matching simulator and agreement coverage.
- Keep the optional AI-reviewer benchmark pre-registered and publish raw outputs if it is run. It is currently marked “Not run” in the README.
- Test with Home Assistant users on their own configurations and report what actually happens.

## Short description

Hauntproof simulates how Home Assistant automations interact through a room. It finds a short, replayable sequence that breaks an EARS house rule, explains every causal step, and checks whether a proposed fix survives the original counterexample plus fresh bounded searches. Everything runs locally in the browser; no home connection and no language model.
