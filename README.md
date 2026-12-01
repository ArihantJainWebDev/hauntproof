# Hauntproof

*Find the ghosts that live between your automations.*

Hauntproof takes a home's Home Assistant automations and a short house specification written in EARS. It simulates event sequences on Home Assistant's timing semantics and a model of how lights change each room's lux. It returns the shortest replayable sequence in which the automations interact to break the specification.

It is not a YAML validator, a linter, an AI assistant, or a single-automation tester. No language model is used anywhere in parsing, simulation, checking or fixing.

**Try it:** https://dhruv-mishra-dm.github.io/hauntproof/ (GitHub Pages, built from `main` by `.github/workflows/deploy.yml`; mirror: https://arnavsx3.github.io/hauntproof/). Everything runs in your browser. Nothing is uploaded.

## The idea in one paragraph

Each rule looks fine alone. "If it's dark, turn the light on" and "if it's bright, turn the light off" fight through the room: the light makes the room bright, the second rule switches it off, the room goes dark, the first rule switches it on again. No line of YAML connects the two rules. Hauntproof plays out many possible evenings in a simulated house, finds the shortest story where the rules fight, and replays it step by step.

## What it finds on the sample houses

Results from `packages/engine/test/explore/mwp6.test.ts` (seed 42, default budget). These are Hauntproof outputs, not Home Assistant results.

| House | Ghost | Shortest counterexample | Locally minimal |
|---|---|---|---|
| Hollow House | Poltergeist: `light.living_room` flips more than 10 times in 1 minute (lux loop between `dark-motion-light` and `bright-light-off`) | `SetAmbient(living_room, dark)`, `Motion(living_room, on)`, `Advance(10 min)` | yes |
| Hollow House | Phantom: `light.hallway` off for longer than 5 s while hallway motion is on (`single` mode, fixed `delay`) | `Motion(hallway, on)`, `Advance(2 min)` | yes |
| Quiet House | none in 300 sequences of ≤20 events | | |

"Locally minimal" means the check removed each step in turn and the ghost disappeared every time. With the environment model switched off, the lux-loop ghost is not found (`test/explore/explore.luxloop.test.ts`, Property 2). The interaction lives in the room, not in the YAML.

## Ghost classes

| Ghost | House-spec pattern | Example |
|---|---|---|
| Poltergeist | `THE HOUSE SHALL NOT <entity> FLIP MORE THAN <n> TIMES IN <window>` | A light flapping in a lux loop |
| Phantom | `WHILE <guard> THE HOUSE SHALL NOT <entity> IS <state> FOR LONGER THAN <tolerance>` | Hall light off while motion is on |
| Unmet response | `WHEN <trigger> THE HOUSE SHALL <entity> IS <state> WITHIN <window>` | Front door not locked within 2 minutes of everyone leaving |
| Runaway | built in | More than 1,000 events at one simulated instant |

## Quick start

Requires Node 22+ and pnpm 10.

```sh
pnpm install
pnpm verify                      # typecheck, then engine and web tests
pnpm -F @hauntproof/web dev      # http://localhost:5173
pnpm -F @hauntproof/web build    # static site in apps/web/dist
pnpm -F @hauntproof/web e2e      # Playwright: keyboard flow, axe, viewports, CSP, no network
```

Open the workspace, pick the Hollow House, and press "Hold a séance". Each finding opens a replay drawer with the causal chain, a timeline and the floorplan.

Run the production suite against a deployed copy with `HP_DEPLOY_URL=https://…/ pnpm -F @hauntproof/web e2e`. Build for a sub-path (as GitHub Pages serves project sites) with `HP_BASE=/hauntproof/`.

## Supported subset

| Area | Modelled |
|---|---|
| Triggers | `state` (entity list, `from`, `to`, `for`), `numeric_state` (`above`, `below`, `for`) |
| Conditions | `state`, `numeric_state`, `and`, `or`, `not` |
| Actions | `light.turn_on/off/toggle`, `switch.*`, `input_boolean.*`, `lock.lock/unlock`, fixed `delay` |
| Modes | `single`, `restart`. `queued` and `parallel` are approximated as `single` and flagged. |
| Environment | Lux only. Temperature is not modelled. |
| House spec | The three EARS patterns above. `IF … THEN` and `WHERE` are not supported. |

Legacy and modern spellings (`trigger`/`triggers`, `platform`/`trigger`, `service`/`action`, and so on) parse to the same model.

**Not supported:** templates and Jinja, `choose`/`if`, `time` conditions, sun and time triggers, blueprint `!input` resolution, `!include` and `!secret` contents. Unsupported triggers and conditions become unknown nodes and both outcomes are explored (an over-approximation). Unsupported actions become no-ops. Every one of them is listed in the coverage panel with its line number.

## What "no ghosts found" means

The search is bounded: by default 300 sequences of up to 20 environment commands (motion, presence, doors, ambient light, manual toggles, time advances), an 8 s timeout, and 24 simulated hours per sequence. "No ghosts found in 300 sequences of ≤20 events" is a statement about that bound. It is not a proof that the house behaves.

## Assumptions

All of them are shown in the app's Assumptions drawer and included in exported reports.

- **Cascade ordering (A-ORD).** Home Assistant documents no ordering for cascades. We apply each action's state change immediately and queue its `StateChanged` event first-in first-out at the current instant. A run executes synchronously up to its first `delay`. When one event matches several triggers, runs start in automation order.
- **Environment.** Room lux = ambient + the contribution of each light that is on. Defaults: 350 lx per living-room light, sensor report interval 2 s, deadband 5 lx, ambient dark 5 / dusk 80 / day 600 lx. Every light that is on counts at full brightness. These are modelled values, not measurements.
- **Built-in oscillation monitor:** more than 4 automation-caused flips in 60 s.
- **House-spec rules.** FLIP rules count only automation-caused flips. `WHILE` rules count a forbidden state only when an automation entered it, so they do not catch a person switching a light off by hand. `ABOVE`/`BELOW` match finite numbers only, which differs from Home Assistant's `numeric_state`.
- **Unvalidated product assumptions:** that users will write EARS house specs, that these misconfigurations are common, and that installers would use the tool.

## Validation status

| Check | Status |
|---|---|
| Engine and web unit/property tests | Run in CI on every push (`pnpm verify`, Ubuntu and Windows) |
| Playwright on the production build | Run in CI, and again against the deployed URL after each deploy |
| Agreement with a real Home Assistant (Docker harness, `validation/`) | Not run yet. No agreement figure is claimed. |
| Performance benchmark (`pnpm -F @hauntproof/web bench:perf`, 5 runs, median) | Script in `apps/web/e2e/perf.bench.ts`. The release figure is not recorded yet. |
| AI-reviewer benchmark (`bench/`) | Not run. No result is claimed. |

## Fixes

The fix templates (`mode: restart`, a hysteresis band computed from the environment model, and `for:` stabilisation) and their bounded re-verification are not connected in this build yet. The Fix button says so. A `for:`-only lux fix will never be reported as fixed: it usually only slows the loop.

## Related work

- **SHACR** ([arXiv 2606.22312](https://arxiv.org/abs/2606.22312), preprint, 2026) detects smart-home rule conflicts with an LLM and a knowledge graph. In its own tables, per-class recall on environment-mediated ("semantic") conflicts is 0.52, and a YAML-only LLM baseline scores F1 0.59–0.72. The paper has internal inconsistencies (for example, 63 scenarios against 88 class instances), so treat these numbers with care.
- **IotSan** ([Nguyen et al., CoNEXT 2018](https://arxiv.org/abs/1810.09551)) model-checks SmartThings apps for interaction-level safety violations. Hauntproof applies a similar idea to Home Assistant YAML with property-based exploration instead of a model checker, and adds an environment channel.
- **Automation Test Kit** ([N4S4/homeassistant-automation-testkit](https://github.com/N4S4/homeassistant-automation-testkit)) tests individual Home Assistant automations. Hauntproof looks at how several automations interact.
- **Spook** ([frenck/spook](https://github.com/frenck/spook)) reports configuration problems such as unknown entity references inside a running Home Assistant. Hauntproof runs offline and looks at behaviour over time.
- Home Assistant's own [automation testing docs](https://www.home-assistant.io/docs/automation/testing/) cover manual triggering and traces of a single automation.

## Built with Kiro

The specs, steering files and hooks used to build this live in [`.kiro/`](.kiro). The engineering journal is [`docs/KIRO_JOURNAL.md`](docs/KIRO_JOURNAL.md).

## Third-party code

Runtime: [`yaml`](https://github.com/eemeli/yaml), [`zod`](https://github.com/colinhacks/zod), [`fast-check`](https://github.com/dubzzz/fast-check), React, [Lucide](https://lucide.dev) icons, and the Inter, Instrument Serif and JetBrains Mono fonts via Fontsource (SIL Open Font License; the licence files ship in the build under `licenses/`). Development: Vite, Tailwind CSS, TypeScript, Vitest, Testing Library, Playwright and axe-core. Exact versions are pinned in the `package.json` files and `pnpm-lock.yaml`.

## License

[MIT](LICENSE)
