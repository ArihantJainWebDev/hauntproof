---
inclusion: always
---

# Testing and security

Source: docs/planning/07, 03 §5, 06 §4, 02 §4–5.

## Test pyramid

| Layer | Tooling |
|---|---|
| Unit (parser normaliser, tag stubs, evaluators, mode logic, env formulas, EARS tokenizer/parser, monitors, fix templates) | Vitest |
| Property-based | fast-check inside Vitest. Print the seed on failure. |
| Integration (YAML → IR → simulator → monitors → explorer → counterexample → fix → re-verify, on fixture houses) | Vitest + golden JSON |
| Regression | Golden findings + `bugfix-*` specs |
| E2E ("sample → investigate → replay → fix → re-verify → export") | Playwright (Chromium) |
| UI / accessibility | axe scan, keyboard-only run, reduced-motion snapshot, viewport sweep at 375 / 900 / 1280 / 1920 |
| Performance | Benchmark script, 5 runs, median reported in the README |
| External: real HA agreement | Docker HA + driver, results in `validation/REPORT.md` |
| External: AI-reviewer benchmark (P1) | Script + raw outputs, `bench/RESULTS.md` |

## Rules

- **Seed logging:** always log the seed. Failures must be replayable via `{seed, path}`.
- Only parseAutomations may catch unexpected exceptions, and it reports them with INTERNAL_ERROR_PREFIX. No other function may catch an exception and turn it into a normal result or diagnostic. Expected failures are returned as values, not thrown. Exception: a catch is also allowed directly around a third-party library call that throws for an expected reason (for example the yaml library's `toJS` alias limit). Such a catch must report unexpected errors with INTERNAL_ERROR_PREFIX.
- **Every bug gets a regression test or property** (a `bugfix-*` spec where applicable).
- Never assert that a random generator produced at least one case of something. Cover that case with a fixed example test instead, and log generator counts for information only.
- Nothing in the validation or benchmark tables is filled in except from real outputs. Do not invent results.

## Engine properties

- PB-1 Legacy and modern renderings parse to the same IR.
- PB-2 `parse` never throws on arbitrary YAML text.
- PB-3 Determinism: same {config, spec, seed, commands} gives an identical trace.
- PB-4 Virtual time is non-decreasing.
- PB-5 `single`: never more than one active run per automation.
- PB-6 `restart`: after a re-trigger with passing conditions, no action from the previous run executes.
- PB-7 `numeric_state`: no two consecutive firings without an intervening non-matching value.
- PB-8 Cascade bound: no command produces more than 1,000 same-instant events without a RunawayLoop finding.
- PB-9 Planted-ghost meta-property: a clean house plus one planted lux loop or `single` bug is found within the default budget.
- PB-10 Clean generated houses produce 0 findings.
- PB-11 Shrunk counterexamples are locally minimal.
- PB-12 Monitors agree with a brute-force reference on random timelines.
- PB-13 A fix reported as verified shows no violation when the original counterexample is replayed.

## MWP acceptance tests

A capability is complete only when its acceptance test passes end to end in the deployed build (02 §4, MWP-1 to MWP-10). Notable ones:

- MWP-5(b): with the environment model disabled the lux-loop ghost is not found; enabled, it is found.
- MWP-6: Hollow House, seed 42, default budget finds the lux loop and the `single`-mode premature-off ghost in ≤10 s on a mid-range laptop (measured). Quiet House finds 0 ghosts.
- MWP-7: the shrunk lux-loop counterexample has ≤6 environment commands, replays from stored seed and path, and is locally minimal.
- MWP-10(c): the `for:`-only lux fix is reported as not fixed.

## Release blockers (no ship if any is true)

1. Any MWP acceptance test fails on the deployed build.
2. PB-3 fails.
3. The Quiet House shows any ghost, or the Hollow House misses a P0 ghost, in the golden run.
4. The `for:`-only lux fix is reported as fixed.
5. The deployed app makes any network request after load, or the CSP is missing.
6. `/.kiro` is missing from the repo or listed in `.gitignore`; license not detected on GitHub; repo is private.
7. The video is ≥ 3:00 or shows a feature that does not work as shown.
8. The README or video states a number not reproducible from the repo.
9. A critical accessibility failure (workflow not completable by keyboard, or axe "critical").
10. A secret appears anywhere in git history (run a secret scan).

## Kiro hooks that enforce this

Create hooks through the IDE Agent Hooks panel and commit the generated JSON. Schema: `{"version":"v1","hooks":[…]}`.

- `engine-tests-on-save` (`PostFileSave`): `pnpm -F engine test`
- `sample-house-golden` (`PostFileSave`): `pnpm golden`
- `verify-before-stop` (`Stop`): `pnpm verify` (root script: typecheck, then test)
- `guard-secrets-and-kiro` (`PreToolUse`, `write`): `node scripts/guard.mjs`. Blocks writes of `.env*`, AWS/HA token patterns, and `.gitignore` edits that add `.kiro`.

## Frontend validation gates

- `pnpm -F @hauntproof/web test` runs Vitest in a deterministic jsdom environment; property failures print `{seed, path}`.
- `pnpm -F @hauntproof/web build` creates the production bundle; `build:test` is the labelled mock build used by shell tests.
- A production asset scan fails on `HP_MOCK_MARKER`, mock scenario names, forbidden claims, inline script bodies, `innerHTML`, `dangerouslySetInnerHTML`, audio, skull glyphs, gradients, `backdrop-filter`, text shadows, infinite animation, and unapproved network URLs.
- Playwright checks the keyboard workflow, focus return, reduced motion, both themes, 375/900/1280/1920 widths, no horizontal overflow, CSP, same-origin requests only, and no requests after load.
- axe checks every shipped state. A finding is not complete until its text causal chain contains the information shown in the SVG twin.
- Web-worker integration tests verify cancellation, stale-message rejection, deterministic replay, timeout bounds, and that YAML/spec/results never cross a network boundary.
- Do not fill performance numbers in docs until the benchmark command has produced them. A mocked shell result is labelled and cannot appear in a production build.

## Security

| Area | Control |
|---|---|
| YAML parsing | Custom tags map to stubs, nothing reads the filesystem or environment. 2 MB size cap. Set `maxAliasCount` explicitly. |
| Malicious input | Values are data only. No Jinja/template evaluation, no `eval`. Entity IDs rendered as text. SVG built from our own components, never from user markup. |
| Browser execution | Engine in a Web Worker. CSP blocks inline scripts and third-party script origins; `connect-src 'self'`. No runtime network calls, asserted by the e2e test. |
| File upload | `.yaml`/`.yml`/`.txt` only, read via FileReader as text, size check before parsing. |
| Persistence | Optional `localStorage` of the last workspace in try/catch. Share links use the URL fragment. "Clear local data" button. |
| Dependencies | Minimal set, lockfile committed, versions pinned, `pnpm audit` in CI. |
| Secrets | The product has none. The validation harness reads an HA long-lived token from an untracked `.env`. Never write `.env` or secret patterns into tracked files. |
| External AI | None in the product. Benchmark LLM calls are a separate script on synthetic configs only. |

REQ-SEC1: the system shall not transmit automation YAML, house specs or results to any external service.

## HA agreement harness

- Docker image `ghcr.io/home-assistant/home-assistant:stable`, pinned to the digest actually used and recorded.
- Drive scenarios through `input_boolean` / `input_number` service calls. Do not use `POST /api/states` (its effect on automations is undocumented).
- Safety: the driver turns off scenario automations after 30 s or 20 flips, whichever comes first.
- Record per scenario: definition files, HA version and digest, raw WebSocket capture, HA traces, Hauntproof trace, diff, verdict, known limitations.
- The harness validates automation semantics and coupling. It does not validate real-world lux physics.

## AI-reviewer benchmark (P1-1)

Pre-register `bench/PROTOCOL.md` (bug set, controls, rubric, exact prompt, model ID and parameters) before running either tool. 10 bugs (including 2 outside our supported subset) and 10 clean controls. Publish all raw outputs and report the result even if the LLM arm wins.
