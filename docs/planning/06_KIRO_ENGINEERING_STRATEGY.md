# 06 — Kiro Engineering Strategy

**Documentation status.** Facts below were verified against the kiro.dev docs today, [V] 28 Nov 2026. Where the docs are ambiguous, the safe practice is stated.

## 0. The Kiro thesis, and what makes it real

> *Kiro turns EARS requirements into correctness properties and property-based tests for software. Hauntproof lets a homeowner write EARS requirements for a **house**, and searches for the minimal sequence of events that breaks them.*

That sentence is true only if both of the following hold, and both must be shown on screen:
1. **We use Kiro's spec → property workflow on our own engine.**
2. **The house-spec language really is EARS.**

A Kiro story should not be manufactured. Every claim in the write-up comes from `docs/KIRO_JOURNAL.md` (see §7).

## 1. Surfaces

| Surface | Use | Why |
|---|---|---|
| **Kiro IDE** | Specs, Correctness/PBT, hooks UI, steering | PBT generation from EARS is an IDE-only feature [V] |
| **Kiro CLI** (v3.6) | Long engine sessions; the `semantics-auditor` review loop; batch fixture runs | The write-up should honestly compare the IDE and the CLI, as the rules ask |
| Kiro Crew | P1-8 only, and probably not feasible | Do not claim it unless it is built |

## 2. Specs (`.kiro/specs/`)

Storage location verified [V]: specs live in `.kiro/specs/`, one folder per feature, with `requirements.md`, `design.md` and `tasks.md`. Bugfix specs use `bugfix.md`.

The on-disk syntax of `tasks.md` is undocumented, so keep whatever Kiro generates.

| Spec folder | Workflow | Key EARS requirements (excerpt) | PBT properties to enable |
|---|---|---|---|
| `ingest-and-ir` | Requirements-first | REQ-P1, REQ-P2 (see `02` §5); "WHEN legacy and modern syntax describe the same automation THE SYSTEM SHALL produce identical IR" | Legacy ≡ modern round-trip; parse never throws (it returns diagnostics) |
| `temporal-simulator` | **Design-first** (the semantics are the hard part) | REQ-S1, REQ-S2; "WHEN a `restart` automation re-triggers with passing conditions THE SYSTEM SHALL cancel the pending delay of the previous run"; "WHEN a numeric value stays on the same side of a threshold THE SYSTEM SHALL NOT fire the numeric_state trigger again" | Determinism per seed; `single` never runs two instances concurrently; `numeric_state` fires only on crossing; clock is monotonic |
| `environment-and-exploration` | Requirements-first | REQ-E1, REQ-X1; "WHEN the environment model is disabled THE SYSTEM SHALL treat sensor values as exogenous" | **Counterfactual property**: lux loop found iff env enabled (fixture); shrunk traces are locally minimal; replay reproduces |
| `house-spec-and-monitors` | Requirements-first | REQ-H1; one requirement per EARS pattern | Parse → print → parse round-trip; monitors agree with a brute-force reference monitor on random timelines |
| `fix-and-reverify` | Requirements-first | REQ-F1; "WHEN a fix only lengthens the oscillation period THE SYSTEM SHALL report the ghost as persisting" | A verified fix leaves no violation for the same seed; the `for:`-only lux fix is never reported as fixed |
| `haunted-twin-ui` | Requirements-first, plus vibe-coded polish | REQ-U1; accessibility requirements | (e2e, not PBT) |
| `bugfix-*` | Bugfix workflow | Current / expected / unchanged behaviour | One regression property per bug |

**Action on day 1:**
- Check which PBT library the IDE's Correctness feature uses for TypeScript. The docs don't say [V].
- If it isn't fast-check, keep the product's own fast-check usage and record the difference in the journal.

**Task waves.** Let Kiro run independent tasks concurrently. The docs say tasks within a wave run concurrently [V-prev]. Example: `ingest-and-ir` and `house-spec-and-monitors` can run in the same wave.

## 3. Steering (`.kiro/steering/`)

| File | Front matter (syntax [V]) | Contents |
|---|---|---|
| `product.md` | `inclusion: always` | Identity, users, ghost classes, **claims policy** (`02` §8), non-goals, microcopy voice |
| `architecture-and-tech.md` | `inclusion: always` | Package layout; "engine = pure TS, no DOM, no network, no Date.now/Math.random"; Zod at boundaries; event-jump clock; ordering assumption A-ORD |
| `ha-semantics.md` | `inclusion: fileMatch`, `fileMatchPattern: "packages/engine/src/**"` | Verified HA semantics, with doc links: state/`for`, numeric crossing, condition-once, modes; plus `#[[file:fixtures/semantics/README.md]]` |
| `testing-and-security.md` | `inclusion: always` | Test pyramid, seed logging, "every bug → regression property", release blockers; YAML safety, CSP, no secrets, no external calls |
| `ui-design.md` | `inclusion: fileMatch`, `fileMatchPattern: "apps/web/**"` | Tokens, typography, motion rules and accessibility from `05` |
| `limitations.md` | `inclusion: auto`, `name: limitations`, `description: "Use when writing README, UI copy, reports or claims about accuracy, coverage or compatibility"` | Supported subset, assumptions, things never to claim |

**Experiment to run and record (genuine "experimentation" evidence):**
1. Generate the `restart` mode implementation **with** and **without** `ha-semantics.md`.
2. Run both against the semantics fixtures and against HA scenario S2.
3. Record pass or fail honestly in the journal.

## 4. Hooks (`.kiro/hooks/*.json`)

**Verified schema [V]:**
- File level: `{"version":"v1","hooks":[…]}`.
- Hook fields: `name`, `trigger`, optional `matcher`, `action` (`{"type":"command","command":…}` or `{"type":"agent","prompt":…}`), `timeout` (seconds), `enabled`.

**Trigger identifiers documented literally [V]:**
- `PostFileSave`
- `Stop`
- `PreToolUse` / `PostToolUse`
- `SessionStart` / `SessionEnd`
- `SubagentStop`
- `PreCompact` / `PostCompact`
- `PermissionRequest`
- `Manual`

**Safe practice:** create each hook in the IDE Agent Hooks panel, then commit the JSON it writes.

| Hook | Trigger | Matcher | Action | Value |
|---|---|---|---|---|
| `engine-tests-on-save` | `PostFileSave` | `packages/engine/src/.*\.ts$` | command: `pnpm -F engine test --run` (fast subset, fixed seed) | A semantic regression is caught immediately. A non-zero exit returns stderr to the agent [V-prev]. Uses no credits. |
| `sample-house-golden` | `PostFileSave` | `(fixtures/.*\.(ya?ml\|spec)$)\|(packages/engine/src/(sim\|env\|explore)/.*)` | command: `pnpm golden` (runs Hauntproof on Hollow and Quiet and diffs against the golden findings) | **Dogfooding:** the product checks its own sample houses on every change |
| `verify-before-stop` | `Stop` | none | command: `pnpm typecheck && pnpm lint` | The agent cannot finish with a broken build |
| `guard-secrets-and-kiro` | `PreToolUse` | `write` (category [V]) | command: `node scripts/guard.mjs` (blocks writes of `.env*`, AWS/HA token patterns, and edits to `.gitignore` that add `.kiro`) | Protects against disqualification and leaked secrets |
| `summon-a-ghost` | `Manual` | none | agent: "Using the ghost-summoner agent, write one new adversarial automation fixture in fixtures/adversarial/ that should produce a ghost in the supported subset; add its expected finding to fixtures/expected.json." | Red-teams the engine and adds regression cases |

**Example: the shape of a hook file** (the trigger string is per the docs example; confirm in the IDE):

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "engine-tests-on-save",
      "trigger": "PostFileSave",
      "matcher": "packages/engine/src/.*\\.ts$",
      "action": { "type": "command", "command": "pnpm -F engine test --run" },
      "timeout": 120
    }
  ]
}
```

**Not adding:**
- Agent hooks on every prompt (credit burn).
- A journal agent hook. The journal is written by hand at the end of each session, because a generated journal would undermine its credibility as evidence.

## 5. Custom agents (`.kiro/agents/*.json` or `.md`)

**Verified [V]:**
- Fields include `name`, `description`, `prompt`, `tools`, `resources`, `mcpServers`, `model`, `hooks`.
- Steering is **not** loaded unless it is listed in `resources`, e.g. `"resources": ["file://.kiro/steering/**/*.md"]`.

| Agent | Tools | Resources | Purpose |
|---|---|---|---|
| `semantics-auditor` | `read`, `@ha-mcp` (read-only tools), `web` | steering + `fixtures/semantics/**` | Reviews every simulator change against `ha-semantics.md` and the HA docs. Its findings are written to the journal by a human. |
| `ghost-summoner` | `read`, `write` (prompt restricts it to `fixtures/adversarial/**`) | steering | Adversarial fixtures |

## 6. MCP

| Server | When | Purpose | Notes |
|---|---|---|---|
| **ha-mcp** (homeassistant-ai/ha-mcp) → local HA Docker | **Development only** | Read real automation config and traces (`ha_config_get_automation`, `ha_get_automation_traces` [V-prev]) while building the agreement scenarios and auditing semantics | Some YAML/file tools need HA ≥ 2026.11 plus beta flags [V-prev]. Use the stable read tools. |
| HA official MCP Server integration | Not used | It exposes entity control, history and logs, but **no automation-config or trace tool** [V-prev] | n/a |
| Context7 (or a similar docs MCP) | Development | Current fast-check, CodeMirror and Vite APIs | Optional |
| Playwright MCP | Development | Kiro drives the UI for e2e checks and screenshots | Optional |

**Runtime:** **no MCP and no network.** The product is fully client-side. Live HA import is out of scope (P2).

## 7. Kiro evidence log (record as it happens)

File: `docs/KIRO_JOURNAL.md`. Append by hand at the end of every work session. Columns:

| Date/time | Surface | Spec / task | What Kiro did | Tests generated or run | Bugs found (and by what: PBT, hook, HA agreement, auditor) | Decision influenced | Hook executions (count) | Commit |
|---|---|---|---|---|---|---|---|---|

Also keep:
- **Screenshots or short screen recordings** of one spec run, one PBT failure with its shrunk counterexample, one hook blocking a bad save, and the auditor's review comments. These are used in the video.
- **Counts for the write-up**, taken from git and the journal, never estimated:
  - requirements
  - properties
  - PBT runs and failures
  - bugfix specs
  - hook firings
- **One honest "Kiro surprised us" moment**, only if it happens.

## 8. Write-up mapping (rules' question list → our evidence)

| Rules question | Evidence source |
|---|---|
| IDE vs CLI vs Web vs Crew | Journal "Surface" column; honest comparison |
| Custom agents | `.kiro/agents/*` + auditor findings |
| Hooks | `.kiro/hooks/*` + firing counts + one blocked save |
| Spec-driven vs vibe | Spec list + the UI polish done by vibe coding, with an example of each |
| Steering | `ha-semantics.md` A/B experiment result |
| MCP | ha-mcp use for the agreement scenarios |
| PBT | Property list, failures caught, the counterfactual property |
| Powers | Only if used. Otherwise say "not used" rather than inventing a use. |

## 9. Frontend planning contract

The frontend is planned as two explicit specs rather than one overloaded UI milestone:

- `ui-shell` is M8a. It owns the Tailwind design system, landing, responsive workspace, parser/spec editors, ingestion, honest run states, findings, coverage, assumptions, themes, persistence, CSP, and the browser test harness. It may use labelled development/test mocks, but its production state is an honest unavailable engine state until M8b is connected.
- `haunted-twin-ui` is M8b. It owns the versioned worker protocol, real investigation adapter, trace projection, SVG twin, replay controls, causal chain, fix/re-verification drawer, export, share fragment, and their release gates. It must never create a parallel simulator in the browser.

The frontend uses React + Vite + Tailwind CSS 4 through the official Vite plugin. Tailwind utilities consume the typed theme tokens and CSS variables from `05`; they are not a second palette. `frontend-engineering.md` governs feature boundaries, service injection, worker messages, typed reducers, focus management, no-network behaviour, and production mock exclusion.

Frontend integration gates are ordered: M8a shell gates first; engine worker and public type exports next; trace projection and replay; then twin, fixes, export/share, and final E2E. A visual placeholder may be shown only for a feature whose service is not connected, and it must be labelled as such. No screenshot, mock finding, fabricated progress, or unmeasured performance number can satisfy an acceptance criterion.
