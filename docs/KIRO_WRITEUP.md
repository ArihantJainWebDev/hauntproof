# How we used Kiro on Hauntproof

Draft. Every statement below comes from `docs/KIRO_JOURNAL.md` (cited by the row's date/time as written there), the git history, or a file in this repository. The structure follows the question list in `docs/planning/06_KIRO_ENGINEERING_STRATEGY.md` §8. Any engine result quoted here is Hauntproof output, not an HA result.

## 1. Surfaces

The journal's "Surface" column has 50 rows. Grouped by surface:

| Surface (as written in the journal) | Rows |
|---|---|
| IDE, Spec mode (`IDE (Spec mode)` 9, `IDE (Spec mode, Claude Opus)` 14) | 23 |
| IDE, vibe chat (`IDE (vibe chat)` 5, `IDE (vibe chat, Claude Opus)` 18) | 23 |
| IDE, Bugfix spec (`IDE (Bugfix spec, Claude Opus)` 1, `IDE (Bugfix spec, Claude Opus 5.5)` 1) | 2 |
| IDE, Agent Hooks panel (`IDE (Agent Hooks panel)`) | 1 |
| IDE, Ergo (`IDE (Ergo)`) | 1 |

Counted with PowerShell over the table rows of `docs/KIRO_JOURNAL.md`, skipping the header and separator lines, grouping on the second column:

```powershell
$rows = Get-Content -Encoding UTF8 docs/KIRO_JOURNAL.md | Where-Object { $_ -match '^\| ' } | Select-Object -Skip 1
$rows | ForEach-Object { ($_ -split '\|')[2].Trim() } | Group-Object
```

06 §1 also planned other surfaces. The journal has no row for any of them:

- Kiro CLI: not used.
- Kiro Web: not used.
- Kiro Crew: not used.

## 2. Spec-driven vs vibe coding

### Specs in `.kiro/specs/`

Types are taken from each spec's `.config.kiro` (`workflowType`, `specType`) and its files.

| Spec | `workflowType` | `specType` | Files |
|---|---|---|---|
| `causal-annotation` | requirements-first | feature | requirements, design, tasks |
| `environment-model` | requirements-first | feature | requirements, design, tasks |
| `explorer` | requirements-first | feature | requirements, design, tasks |
| `fix-and-reverify` | requirements-first | feature | requirements, design, tasks |
| `ha-agreement` | requirements-first | feature | requirements, design, tasks |
| `haunted-twin-ui` | requirements-first | feature | requirements, design, tasks |
| `house-spec-and-monitors` | requirements-first | feature | requirements, design, tasks |
| `ingest-and-ir` | requirements-first | feature | requirements, design, tasks |
| `sample-houses` | requirements-first | feature | requirements, design, tasks, `thread-check.md` |
| `temporal-simulator` | design-first | feature | requirements, design, tasks |
| `trigger-unmodelled-keys` | requirements-first | bugfix | `bugfix.md`, design, tasks |
| `ui-shell` | requirements-first | feature | requirements, design, tasks |
| `zero-durations` | requirements-first | bugfix | `bugfix.md`, design, tasks |

That is 10 requirements-first feature specs, 1 design-first feature spec and 2 Bugfix specs (13 in total).

### Spec example: `temporal-simulator` (design-first)

- 30 Nov 14:06: Kiro wrote a semantics register before any architecture, with 40 rows each marked Verified, Inferred or Assumption. It then read Home Assistant source at commit e8ded26 and checked the design against it. The check found that the design decided `numeric_state` crossing by comparing old and new values, while HA uses a per-trigger armed flag. The design was rewritten before any code.
- 30 Nov 14:57: requirements in EARS were written from the design, with every property traced to a requirement.
- 30 Nov 19:01: property tests failed twice on contradictions in the spec itself (Property 5 and Property 7, see section 6). The journal records: "Two spec contradictions found by property tests, not by review."

### Vibe example: UI upgrade (1 Dec 15:45)

In one vibe chat session Kiro picked Base UI, Sonner, cmdk and motion, redesigned the landing page and added a ⌘K command menu. The checks around it caught several problems: Sonner injects an inline `<style>` that the CSP blocks (a Vite plugin now strips it), NumberFlow was dropped because it needs an inline shadow-DOM style and a gradient mask, the CSS scan caught a `backdrop-filter` that Tailwind generated from motion's `transition` prop, and axe flagged a name mismatch on the ⌘K button.

### What each style was good and bad at, from the journal

Spec mode, good:

- Open questions came before requirements: ingest-and-ir (answered over three rounds, 30 Nov 00:48), environment-model E-01 to E-09 (30 Nov 20:31), explorer X-01 to X-15 (30 Nov 22:03), fix-and-reverify F-01 to F-20 (1 Dec 20:22).
- Design checks against HA source found mismatches before code was written (30 Nov 14:06).
- Every property was traced to a requirement and every test was marked required (30 Nov 00:48, 30 Nov 14:57).

Spec mode, bad:

- Generated tasks contained commands that did not work: `pnpm -F engine test --run` (the script already has `--run`) and `pnpm lint` (which does not exist). The first was caught before any task ran, and `pnpm lint` was removed from the checkpoints (30 Nov 14:57).
- A design can carry a bug into code: the explorer design's pseudocode iterated an `fc.commands` value, which Property 12 later showed to be wrong (30 Nov 23:08).
- The same mistake came back three times in ingest-and-ir (catch-all blocks that hid errors), which led to a steering rule (30 Nov 01:03).
- The journal records costs for two ingest-and-ir sessions: about 3.7 credits for design and tasks (30 Nov 00:48) and about 26 credits for tasks 6.2 to 8.4 (30 Nov 01:28).

Vibe chat, good:

- Fast UI passes driven by screenshots and axe: for example the visual pass at 375/1024/1280/1440 px in both themes (30 Nov 23:30).
- Connecting the real explorer exposed problems the mocks hid, such as a 1,205-step trace whose causal list took over 1 s to open (30 Nov 23:59).

Vibe chat, bad:

- Several problems were found after the fact rather than by a planned check: the CSP eval error from zod's JIT, found by a Firefox run against the deployed site (1 Dec 18:00); diagram labels that overflowed, reported from the deployed site (1 Dec 19:10); and a flip counter that counted manual toggles, found by Kiro in review (1 Dec 14:40).

## 3. Steering

Files in `.kiro/steering/`, with their inclusion mode and what each one fixes in place:

| File | Inclusion | Fixes in place |
|---|---|---|
| `product.md` | always | Identity, users, ghost classes, the claims policy, non-goals and microcopy voice. |
| `architecture-and-tech.md` | always | Package layout, engine purity rules, pipeline, stack, supported subset, A-ORD, termination bounds, environment defaults, explorer budget, fix templates and frontend architecture. |
| `testing-and-security.md` | always | Test pyramid, seed logging, the catch-block rule, the "every bug gets a regression test" rule, PB-1 to PB-13, MWP tests, release blockers, hooks and security controls. |
| `ha-semantics.md` | fileMatch `packages/engine/src/**` | HA semantics for triggers, conditions, modes, delay and wait, cascade ordering, syntax and termination, the S1 to S5 scenarios and sources; it includes `fixtures/semantics/README.md`. |
| `ui-design.md` | fileMatch `apps/web/**` | Visual language: tokens, typography, motion, components, screens, accessibility and performance budgets. |
| `frontend-engineering.md` | fileMatch `apps/web/**` | Application boundaries, React structure, the Tailwind contract, interaction contracts and quality gates. |
| `limitations.md` | auto (`name: limitations`) | What never to claim, the supported subset, assumptions to disclose and evidence caveats. |

06 §3 planned six files. `frontend-engineering.md` was added in the 30 Nov M8a/M8b planning session.

Steering rules the journal records being added because of something that went wrong:

- Only `parseAutomations` may catch unexpected errors (30 Nov 01:03), later amended to allow a catch around a third-party call that throws for an expected reason (30 Nov 01:28).
- "Never implement crossing by comparing old and new values." (30 Nov 14:06)
- Never assert that a random generator produced at least one case (30 Nov 22:41).

Steering A/B experiment (06 §8): not done.

06 §5 assumed that a custom agent gets steering only through `resources`. The current Kiro docs disagree with each other on this, and we did not test which one applies in the IDE. The current Kiro custom-agent configuration reference (https://kiro.dev/docs/custom-agents/configuration-reference/, section "Disabling default resource inheritance") says: "By default, custom agents inherit default resources (steering files, skills, and `AGENTS.md`) alongside their own configured resources." The Kiro steering page (https://kiro.dev/docs/steering/) still says: "When using custom agents, steering files are not automatically included." We set the semantics-auditor's resources explicitly, so it gets the steering under either reading. Its front matter in `.kiro/agents/semantics-auditor.md`:

```yaml
resources:
  - file://.kiro/steering/**/*.md
  - file://fixtures/semantics/**
```

## 4. Hooks

Files in `.kiro/hooks/`:

| File | Trigger | Matcher | Command | Timeout |
|---|---|---|---|---|
| `engine-tests-on-save.json` | `PostFileSave` | `packages[\\/]engine[\\/]src[\\/].*\.ts$` | `pnpm -F engine test` | none set |
| `sample-house-golden.json` | `PostFileSave` | `fixtures[\\/].*\.(ya?ml\|ears\|json)$\|packages[\\/]engine[\\/]src[\\/](sim\|env\|explore\|fix)[\\/]` | `pnpm golden` | 60 s |
| `verify-before-stop.json` | `Stop` | none | `pnpm verify` | 180 s |
| `guard-secrets-and-kiro.json` | `PreToolUse` | `write` | `node scripts/guard.mjs` | 10 s |

The matchers are shown as regular expressions after JSON unescaping.

The first two hooks were created in the IDE Agent Hooks panel on 30 Nov 15:19 (commit 92a555b). `sample-house-golden` and `guard-secrets-and-kiro` were added on 1 Dec 21:21 (commit 26936cb).

### Firing evidence

The journal's "Hook executions" column:

- 11 rows say 0. All of them sit above the 30 Nov 15:19 row in which the first hooks were created.
- 38 rows say "not counted".
- 1 row (1 Dec 21:21) has a count: "guard-secrets-and-kiro: 1 block; verify-before-stop: 1 failing run that caught the bug".

What that row's "Bugs found" text records:

- `guard-secrets-and-kiro` blocked a real write of `.env.test-guard`.
- `verify-before-stop` caught a Property 11 failure in fix-and-reverify (seed -928522657). The same property had failed first in Kiro's own `pnpm verify` run (seed 1329014777). The fix is in commit f07c51d.

Firings of `engine-tests-on-save` and `sample-house-golden`: not counted. Hook firings during the zero-durations Bugfix spec: not counted.

### What setting up the hooks taught us

- The file pattern field takes a regular expression, not a glob, so the first pattern would never have matched (30 Nov 15:19).
- `&&` may not work in Windows PowerShell, so the stop command moved into a `package.json` script (30 Nov 15:19).
- The Kiro docs did not list the `tool_input` fields for built-in writes, so Kiro added a temporary probe hook and recorded the real payload (`fs_write`: path, text; `str_replace`: path, oldStr, newStr) before writing the guard (1 Dec 21:21).
- The docs disagree on which exit codes block a `PreToolUse` call, so the guard exits 2, which blocks under every reading (1 Dec 21:21).

### Known limits (1 Dec 21:21)

- Shell writes are not checked by the guard.
- File-save hooks fire only on agent edits, not manual saves.

## 5. Custom agents

One agent exists: `.kiro/agents/semantics-auditor.md`, added in commit 4a4c5e0.

- Tools: `["read", "web"]`.
- Resources: `file://.kiro/steering/**/*.md` and `file://fixtures/semantics/**`.
- Denied permissions: `fs_write` on `**` and `shell` on `*`, both `effect: deny`.

Its prompt tells it to cite a file and line and a source for every finding, to label each finding `confirmed by a fixture or HA run` or `unverified`, and never to edit files. 06 §5 also planned an `@ha-mcp` tool for this agent and a second agent, `ghost-summoner`. Neither exists in `.kiro/`.

### The zero-durations story

1. The semantics-auditor reported that Home Assistant treats a zero wait as no wait: `delay: 0` does not wait or yield, and `for: 0` fires like no `for:` (journal, 2 Dec 00:41; `.kiro/specs/zero-durations/bugfix.md`).
2. We checked this against HA source at commit e8ded26: `_async_step_delay` returns at once when the delay is 0, and the `state` and `numeric_state` triggers call the action directly when `for` is 0. Hauntproof instead treated `delay: 0` as a yield and `for: 0` as a wait at the same instant.
3. Kiro ran the `zero-durations` Bugfix spec in the order set in `tasks.md`:
   - Tests first: task 1 tests (a), (b) and (c) failed on the old code. Test (a) first failed only because the two simulators were advanced in different steps; one line of test setup changed and no assertion changed.
   - A preservation baseline on the old code: a digest over 300 seeded houses. The digest was equal before and after the change.
   - The change itself: `effectiveWaitMs` in `packages/engine/src/sim/duration.ts` and a `continue` action step.
   - Rewritten old-behaviour tests, new properties (Property 1 runs 1,000 cases per run), and updated design, requirements, steering, README and limitations.
4. Gates recorded in the journal: `pnpm golden` 51/51 with no fixture changes, determinism 4/4, and the four M7 verdicts did not change. A `for: 0` lux trigger still finds the same lux loop. Hauntproof output, not an HA result.
5. Register row R-18 is now marked verified from HA source, and the new row R-42 covers `for: 0`.
6. New disclosed limit: the `for:` stabilisation fix treats `for: 0` as already having `for:` and does not patch it.

Commit: 82691ee. The auditor's own report is not stored in the repository; its finding is recorded in the journal and in `bugfix.md`.

### The trigger-unmodelled-keys story

This story started from the semantics-auditor's `attribute:` finding. Writing the spec found the other trigger keys, `enabled` and the condition keys.

1. The semantics-auditor reported the `attribute:` case, where the parser dropped a key without any message (journal, 2 Dec 18:22). Writing the Bugfix spec found the rest: keys on `state` and `numeric_state` triggers that Hauntproof does not model (`attribute`, `not_from`, `not_to`, `value_template`, `options` and unknown keys) were dropped. So were unknown condition keys, and a false or non-boolean `enabled` on triggers, conditions, service actions and `delay` actions. For example, `attribute:` made the trigger watch the entity's state instead of the attribute, and nothing appeared in the coverage panel (`.kiro/specs/trigger-unmodelled-keys/bugfix.md`, Introduction). This contradicted the README's coverage-panel sentences at the time.
2. `bugfix.md` checks each key against Home Assistant source at commit e8ded26 in a key inventory. Statements it marks [inferred] were not run against Home Assistant.
3. Kiro ran the `trigger-unmodelled-keys` Bugfix spec in the order set in `tasks.md`:
   - Tests first: the exploration tests were written and run on the unfixed code (task 1).
   - A preservation baseline on the unfixed code (task 2). The combined digest was equal before and after the change: 2a00ca3c297035f1dfed4d13aa8f6fed99278196ac118a0d4ab8a3b09666532a.
   - The change itself (task 3): a shared `enabled` classifier, a key allow-list for triggers in `triggers.ts`, an `enabled` check in `actions.ts`, and `enabled` and key checks in `conditions.ts`. These keys and `enabled` values now make the construct Opaque, and it is listed in the coverage panel.
   - New properties and fixed examples (task 5), documentation (task 6) and integration tests (task 7).
   - One correction during the work: the expected `coverage.supported` value in one new fixed example came from a miscalculation in the design. It was corrected in the test, `design.md` and `tasks.md`.
4. Gates recorded in the journal: `pnpm golden` 51 of 51, the preservation digest unchanged, and the four M7 verdicts did not change. Hauntproof output, not an HA result.
5. Not changed in code: `match` on a `state` condition (the user's decision, `bugfix.md` Introduction) and the ignored action and automation keys. They are disclosed in the README under **Ignored keys** and in the ignored-keys item of `.kiro/steering/limitations.md`.

Commit: the journal row records "this commit". The auditor's own report is not stored in the repository; its finding is recorded in the journal.

## 6. Property-based testing

### Named properties and the tests that implement them

Found by searching each spec's `design.md` for property headings (causal-annotation lists them as P1 to P10 in a table) and searching the test files for the property names. Engine paths are relative to `packages/engine/test/`; web paths to `apps/web/test/`; validation paths to `validation/test/`. `sample-houses` has no properties (its design says property-based testing does not apply), and `haunted-twin-ui` states its properties without numbers, so neither appears below.

**ingest-and-ir**

| # | Statement | Test |
|---|---|---|
| 1 | Legacy and modern syntax parse identically | `parse/legacyModern.property.test.ts` |
| 2 | Parser never throws, never hits an internal error, and every diagnostic has a message | `parse/neverThrows.property.test.ts` |
| 3 | Parsing is deterministic | `parse/determinism.property.test.ts` |
| 4 | Coverage invariant | `parse/coverage.property.test.ts` |
| 5 | Size cap boundary | `parse/sizeCap.property.test.ts` |
| 6 | List-form entity_id expansion preserves coverage and semantics | `parse/conditions.property.test.ts` |
| 7 | Duration conversion is total and ordered correctly | `parse/durations.property.test.ts` |

**temporal-simulator**

| # | Statement | Test |
|---|---|---|
| 1 | Determinism (PB-3, REQ-S1, MWP-4b) | `sim/determinism.property.test.ts` |
| 2 | Non-decreasing time (PB-4) | `sim/time.property.test.ts` |
| 3 | `single` mode (PB-5) | `sim/modes.property.test.ts` |
| 4 | `restart` cancels the old run (PB-6) | `sim/modes.property.test.ts` |
| 5 | Crossing only (PB-7) | `sim/numeric.property.test.ts` |
| 6 | Cascade bound (PB-8, R-30) | `sim/cascade.property.test.ts`, `sim/cascade.test.ts` |
| 7 | Runaway report content (REQ-S2) | `sim/runaway.property.test.ts` |
| 8 | Premature off (S2, `single`) | `sim/fixtures.s2.single.test.ts` |
| 9 | Delayed off (S2, `restart`) | `sim/fixtures.s2.restart.test.ts` |
| 10 | S3, `for` reset | `sim/fixtures.s3.test.ts` |
| 11 | Cancellation never advances the clock | `sim/cancellation.test.ts` |
| 12 | Writes are changes | `sim/writes.property.test.ts` |
| 13 | Conditions once | `sim/conditionsOnce.test.ts` |
| 14 | Condition before mode | `sim/modes.property.test.ts` |
| 15 | Opaque determinism | `sim/opaque.property.test.ts` |
| 16 | Shape | `sim/trace.test.ts` |
| 17 | Error as value | `sim/errors.test.ts` |
| 18 | Horizon | `sim/horizon.test.ts` |
| 19 | Ordering-policy robustness | `sim/ordering.property.test.ts` |
| 20 | From-only `for:` wait (R-34, R-04) | `sim/waits.property.test.ts` |

**environment-model**

| # | Statement | Test |
|---|---|---|
| 1 | Report interval (MWP-5a) | `env/mwp5a.property.test.ts` |
| 2 | Lux loop with the environment | `env/counterfactual.test.ts` |
| 3 | Lux loop without the environment | `env/counterfactual.test.ts` |
| 4 | Disabled equals absent | `env/disabled.property.test.ts` |
| 5 | Determinism with the port (PB-3) | `env/determinism.property.test.ts` |
| 6 | Formula at scheduling time | `env/reports.property.test.ts` |
| 7 | Restart and deadband | `env/reports.property.test.ts` |
| 8 | Area isolation | `env/reports.property.test.ts` |
| 9 | No reports without ambient | `env/reports.property.test.ts` |
| 10 | Reconstruction from the trace | `env/reconstruct.property.test.ts` |

**house-spec-and-monitors**

| # | Statement | Test |
|---|---|---|
| 1 | Monitor → print → parse round trip | `spec/roundtrip.property.test.ts` |
| 2 | Surface-form parse → print → parse stability | `spec/surfaceForm.property.test.ts` |
| 3 | Print idempotence | `spec/printIdempotence.property.test.ts` |
| 4 | Parser is total and never throws | `spec/parseHouseSpec.total.property.test.ts` |
| 5 | Parser determinism | `spec/parseHouseSpec.determinism.property.test.ts` |
| 6 | Size cap boundary | `spec/sizeCap.property.test.ts` |
| 7 | Finite-number rule is strict | `spec/number.property.test.ts` |
| 8 | Monitors agree with the brute-force reference (PB-12) | `spec/reference.property.test.ts` |
| 9 | Online vs batch / chunking independence | `spec/chunking.property.test.ts` |
| 10 | Runner rejects bad ordering without losing state | `spec/ordering.property.test.ts` |
| 11 | At most one violation per monitor and per oscillation entity | `spec/uniqueness.property.test.ts` |
| 12 | No oscillation violation for an entity with a Stability monitor | `spec/oscillationSkip.property.test.ts` |

**explorer**

| # | Statement | Test |
|---|---|---|
| 1 | Lux loop found on the M3 house (MWP-7) | `explore/explore.luxloop.test.ts` |
| 2 | Explorer-level counterfactual (MWP-5b) | `explore/explore.luxloop.test.ts` |
| 3 | Slowed loop caught only by the Loop_Check | `explore/explore.slowloop.test.ts` |
| 4 | Loop_Check unit cases | `explore/loopCheck.property.test.ts` |
| 5 | Findings are unique per key, chain is minimal | `explore/explore.luxloop.test.ts` |
| 6 | Shrunk counterexamples are locally minimal (PB-11) | `explore/explore.planted.property.test.ts` |
| 7 | Planted ghost found (PB-9) | `explore/explore.planted.property.test.ts` |
| 8 | Determinism (PB-3) | `explore/explore.determinism.property.test.ts` |
| 9 | Timeout | `explore/explore.budget.test.ts` |
| 10 | Exact bound | `explore/explore.budget.test.ts` |
| 11 | Replay robustness | `explore/replay.test.ts` |
| 12 | Generated commands are valid | `explore/commands.property.test.ts` |

**causal-annotation**

| # | Statement | Test |
|---|---|---|
| 1 | Two annotations of the same input are deep-equal | `annotate/shape.property.test.ts` |
| 2 | One step per trace step with matching index, time and channel; JSON and `structuredClone` round trips | `annotate/shape.property.test.ts` |
| 3 | Every non-opaque automation step names a trigger entity with an earlier effect | `annotate/steps.property.test.ts` |
| 4 | Every sensor report matches the modelled lux | `annotate/lux.property.test.ts` |
| 5 | Every automation step has `conditionsExact: true` | `annotate/steps.property.test.ts` |
| 6 | With user text masked, no text field contains a forbidden word | `annotate/lux.property.test.ts` |
| 7 | Flip counts equal a brute-force count at every step | `annotate/flips.property.test.ts` |
| 8 | Changing one stored step gives `trace_mismatch` at or before that index | `annotate/shape.property.test.ts` |
| 9 | Every state step without a cause has an environment cause or `none` | `annotate/steps.property.test.ts` |
| 10 | `roomLux` changes only for areas with a `lux` entry | `annotate/lux.property.test.ts` |

**fix-and-reverify**

| # | Statement | Test |
|---|---|---|
| 1 | Patch round trip to the intended IR | `fix/patch.roundtrip.property.test.ts` |
| 2 | Comments survive patching | `fix/patch.comments.property.test.ts` |
| 3 | Edits use the target's key style | `fix/patch.keystyle.property.test.ts` |
| 4 | Diff round trip and line numbering | `fix/diff.property.test.ts` |
| 5 | Idempotence of each template | `fix/idempotence.property.test.ts` |
| 6 | Proposal entries are complete, ordered, and scoped | `fix/proposal.property.test.ts` |
| 7 | Hysteresis threshold and applicability | `fix/hysteresis.property.test.ts` |
| 8 | Oscillating-trigger selection for `for_stabilisation` | `fix/oscillation.property.test.ts` |
| 9 | Motion-clear applicability | `fix/motionClear.property.test.ts` |
| 10 | Rationale and assumes content | `fix/text.property.test.ts` |
| 11 | No banned words in any rendered text | `fix/bannedWords.property.test.ts`, `fix/bugfix-banned-words-overlap.test.ts` |
| 12 | Ghost identity is well defined | `fix/identity.property.test.ts` |
| 13 | Verdict combination and precedence | `fix/verdict.property.test.ts` |
| 14 | Replay reproduces the original on the unpatched IR | `fix/replay.property.test.ts` |
| 15 | Explored-bound aggregation | `fix/bound.property.test.ts` |
| 16 | Verdict text is a bound in the required shape | `fix/verdictText.property.test.ts` |
| 17 | Determinism | `fix/determinism.property.test.ts` |
| 18 | Written durations round-trip through the parser | `fix/durations.property.test.ts` |

**ha-agreement**

| # | Statement | Test |
|---|---|---|
| 1 | Comparator reflexivity | `comparator.reflexive.property.test.ts` |
| 2 | Comparator symmetry | `comparator.symmetry.property.test.ts` |
| 3 | Tolerance metamorphic | `comparator.tolerance.property.test.ts` |
| 4 | S1 exact Flip count | `comparator.flips.property.test.ts` |
| 5 | Capture round-trip | `capture.roundtrip.property.test.ts` |
| 6 | Generator single-source equality | `generator.property.test.ts` |
| 7 | Results_Scan detects planted tokens | `secrets.property.test.ts` |
| 8 | Hauntproof_Runner determinism | `runner.property.test.ts` |

**ui-shell**

| # | Statement | Test |
|---|---|---|
| 1 | Gutter markers match the reference derivation | `sources.test.tsx` |
| 2 | File gate reads exactly the acceptable files | `sources.test.tsx` |
| 3 | Findings list renders one ordered case per finding | `investigation.test.tsx` |
| 4 | Coverage chip and panel agree with Coverage | `sources.test.tsx` |
| 5 | Workspace store round-trips | `workspace.test.tsx` |
| 6 | Diagnostics blob contains no user data | `investigation.test.tsx` |

**zero-durations**

| # | Statement | Test |
|---|---|---|
| 1 | Zero durations behave as absent | `sim/bugfix-zero-durations.property.test.ts`, `sim/bugfix-zero-durations.test.ts` |
| 2 | Absent and positive durations are unchanged | `sim/bugfix-zero-durations.property.test.ts` (pure-layer differential) |
| 3 | `for: 0` keeps the armed-flag rule | `sim/numeric.property.test.ts`, `sim/bugfix-zero-durations.test.ts` case (c) |
| 4 | Parser, validation and fix template treat zero as written | `parse/triggers.test.ts`, `parse/actions.test.ts`, `sim/simulator.validate.test.ts`, `fix/forStabilisation.test.ts` |

The zero-durations preservation digest (Property 2 at simulator level) ran from a scratch test that the tasks required to be deleted after the comparison (task 7.2).

**trigger-unmodelled-keys**

Names are the `describe` names in `parse/bugfix-trigger-unmodelled-keys.property.test.ts`. The other tests are the `describe` blocks named in the Test column of the same spec's fixed-example file (`parse/bugfix-trigger-unmodelled-keys.test.ts`) and integration file (`parse/bugfix-trigger-unmodelled-keys.integration.test.ts`).

| # | Statement | Test |
|---|---|---|
| 1 | Unmodelled trigger keys make the trigger Opaque | `parse/bugfix-trigger-unmodelled-keys.property.test.ts`; `parse/bugfix-trigger-unmodelled-keys.test.ts` ("bugfix: unmodelled trigger and condition keys and non-true-like enabled make the construct Opaque"); `parse/bugfix-trigger-unmodelled-keys.integration.test.ts` ("Hollow House with attribute on one state trigger (in memory)") |
| 2 | Preservation: neutral keys, true-like `enabled` and `match` leave the parse unchanged | `parse/bugfix-trigger-unmodelled-keys.property.test.ts`; `parse/bugfix-trigger-unmodelled-keys.test.ts` ("fixed examples that hold before and after the fix") |
| 3 | `enabled` that is not true-like makes the construct Opaque | `parse/bugfix-trigger-unmodelled-keys.property.test.ts`; `parse/bugfix-trigger-unmodelled-keys.test.ts` ("bugfix: …"); `parse/bugfix-trigger-unmodelled-keys.integration.test.ts` ("parse to simulate with disabled constructs, Hauntproof output, not an HA result") |
| 4 | `enabled` classification matches `cv.boolean` | `parse/bugfix-trigger-unmodelled-keys.property.test.ts`; `parse/bugfix-trigger-unmodelled-keys.test.ts` ("fixed examples for the fixed code") |
| 7 | An unknown condition key makes the condition Opaque | `parse/bugfix-trigger-unmodelled-keys.property.test.ts`; `parse/bugfix-trigger-unmodelled-keys.test.ts` ("bugfix: …") |

The design's Properties 5 and 6 have no new test file. Property 5 (parser-wide invariants) runs through generators extended for this spec in `parse/coverage.property.test.ts`, `parse/legacyModern.property.test.ts`, `parse/determinism.property.test.ts` and `parse/neverThrows.property.test.ts`; each file marks the extension with a "Spec trigger-unmodelled-keys (design Property 5)" comment. Property 6 (downstream results unchanged) re-runs the existing simulator, explorer, fix, environment, spec and annotation suites (`tasks.md`, task 5.6). Like zero-durations, the preservation digest ran from a scratch test that the tasks required to be deleted after the comparison (task 7.4).

### Bugs a property or hook caught

From the journal's "Bugs found" column only. "Where" says whether the fault was in product code, the spec or the test.

| Journal row | Caught by | What was wrong | Where | Seed |
|---|---|---|---|---|
| 30 Nov 01:39 | ingest-and-ir property test | The test called `fc.fullUnicodeString`, which fast-check 4 does not have | test | not given |
| 30 Nov 2026 (ui-shell tasks 1–12) | ui-shell Property 6 | Diagnostics redaction matched only ASCII entity IDs, so `light.α` leaked into the bug report text | product code | not given |
| 30 Nov 2026 (ui-shell tasks 1–12) | ui-shell Property 6 | Two generator mistakes: an entity not in the YAML, and `light.θ` counted as present because it is a substring of `light.θα` | test | 715123310 (the second) |
| 30 Nov 2026 (ui-shell tasks 1–12) | share-decode property | The input "0" made `atob` throw a jsdom DOMException that the `instanceof` check missed | product code | not given |
| 30 Nov 19:01 | temporal-simulator Property 5 (PB-7) | The property used a closed window [T − for, T], which contradicts R-37; changed to [T − for, T) | spec and test | -1613228103 |
| 30 Nov 19:01 | temporal-simulator Property 7 | With a cascade bound of 1, environment events alone used up the bound and the runaway listed no automations; the spec now allows an empty list | spec | not given |
| 30 Nov 23:08 | explorer Property 12 | Iterating an `fc.commands` value yields fast-check's internal wrappers, not the commands; the same bug was in the design's pseudocode | product code and design | -804405273 |
| 1 Dec 20:22 | fix-and-reverify Property 5 | `restart_mode` and `hysteresis` patched the next matching automation on a second application | product code | -280774320 (`restart_mode`), -1845749354 (`hysteresis`) |
| 1 Dec 20:22 | fix-and-reverify Property 3 | Wrong test oracle on key style for an appended automation | test | not given |
| 1 Dec 21:21 | fix-and-reverify Property 11, in Kiro's `pnpm verify` run and then in the `verify-before-stop` hook | `checkBannedWords` masked user values longest first, so a longer id could hide part of a shorter one | product code | 1329014777 (`pnpm verify`), -928522657 (hook) |

The journal also records failures of random "at least one case" checks (30 Nov 19:01, 30 Nov 22:41). They led to the steering rule in section 3 and were replaced by fixed example tests.

### The counterfactual test

`docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md`, "Counterfactual test", row ③:

> Environment model | **The lux feedback loop becomes undetectable** (no YAML edge links light → lux) | ✅ MWP-5(b): ghost found with env, not found without

Tests that automate it:

- `packages/engine/test/env/counterfactual.test.ts`, environment-model Properties 2 and 3: the same lux-loop house and commands, seed 42, simulated with the environment model on and off. On, `light.living` must flip more than the oscillation limit and the oscillation monitor must report it. Off, it must flip at most once, with no sensor report and no oscillation report. The journal (30 Nov 21:07) records the run: with the model on, `light.living` flips 31 times, every 2 s from 0 to 60 s; with it off, once, at 0 s. Hauntproof output, not an HA result.
- `packages/engine/test/explore/explore.luxloop.test.ts`, explorer Property 1 (lux loop found) and Property 2 (no finding with the environment model disabled, after the full budget of 300 sequences, without a timeout).
- `apps/web/test/engineHandler.test.ts`, "room physics off (MWP-5b in the worker)": on the Hollow House the lux loop disappears and the `single`-mode phantom stays. The journal (1 Dec 17:15) also records a production Playwright test of the same switch.

This section covers row ③ only. The other rows of that table are not mapped to tests here.

## 7. MCP and Powers

MCP: not used.

Powers: not used.

## 8. HA agreement

From [`validation/REPORT.md`](../validation/REPORT.md) and `validation/summary.json`, in the report's wording:

- "Agrees with real Home Assistant on the 4 scenarios we tested (results in repo)."
- "4 of 4 P0 scenarios with 3 completed Runs agree": s1, s2-single, s2-restart and s3, each with verdict agree and 3 completed Runs. `summary.json` gives `scenariosRun` 4, `scenariosAgree` 4, `runs` 3 for each scenario, and an empty `disagreeOrNotRun`.
- "Tolerance: ±1000 ms on each offset from T0."
- HA_Version: `2026.11.3`, for every scenario.
- S1 run-1: "failed (automations_not_on)". The report lists it under "Runs not counted" and keeps its Run_Record.

## 9. Numbers summary

| Item | Value |
|---|---|
| Engine tests (latest journal row, final `pnpm verify` of trigger-unmodelled-keys) | 2,422 in 223 files |
| Web tests (same run) | 317 in 26 files |
| Validation tests (same run) | 355 in 28 files |
| Guard tests (same run) | 13 |
| Journal rows | 51 |
| Specs in `.kiro/specs/` | 13 |
| Hooks in `.kiro/hooks/` | 4 |
| Named properties in the specs' `design.md` files | 114 |

How the counts were made (PowerShell, from the repository root):

- Journal rows: the command in section 1.
- Specs: `(Get-ChildItem .kiro/specs -Directory).Count` gives 13.
- Hooks: `(Get-ChildItem .kiro/hooks -File).Count` gives 4.
- Properties: the method of section 6. In each spec's `design.md`, collect the numbers of lines that start with `Property N` (optionally after `#` or `**`) and of table rows that start with `| PN |`, then count the distinct numbers per spec and add them up. Per spec: causal-annotation 10, environment-model 10, explorer 12, fix-and-reverify 18, ha-agreement 8, haunted-twin-ui 0, house-spec-and-monitors 12, ingest-and-ir 7, sample-houses 0, temporal-simulator 20, trigger-unmodelled-keys 7, ui-shell 6, zero-durations 4. Without trigger-unmodelled-keys the same command gives the earlier total of 107.

```powershell
Get-ChildItem .kiro/specs -Directory | ForEach-Object {
  $f = Join-Path $_.FullName 'design.md'
  if (Test-Path $f) {
    $m = Select-String -Path $f -Pattern '^(#+\s*|\*\*)?Property (\d+)\b|^\|\s*P(\d+)\s*\|' -AllMatches
    $nums = $m | ForEach-Object { $g = $_.Matches[0].Groups; if ($g[2].Success) { $g[2].Value } else { $g[3].Value } } | Sort-Object { [int]$_ } -Unique
    "{0}: {1}" -f $_.Name, @($nums).Count
  }
}
```
