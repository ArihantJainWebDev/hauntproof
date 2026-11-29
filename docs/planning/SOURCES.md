# SOURCES: Final Readiness

**Reliability levels**
- **High:** the official or primary source was read directly.
- **Medium:** the source was fetched, but it is a secondary source or a preprint.
- **Low:** only a search-result summary was seen.

All sources were accessed on **28 Nov 2026**.

## 1. Hackathon (re-verified today in the browser)

| Source | Reliability | Verified today |
|---|---|---|
| https://kiroween.devpost.com/rules | High | "Updated November 16, 2026". Submission period ends Dec 4 2026, 2:00 pm PT. Credits request deadline is Tue Dec 1, 12:00 pm PT. The video "should be less than three (3) minutes". `/.kiro` must be at the repo root and must not be gitignored. Five criteria at 20% each. |
| https://kiroween.devpost.com/ | High | 20,039 participants. Category descriptions. Kiro IDE, CLI, Web and Crew are all allowed. |
| https://kiroween.devpost.com/updates | High | No posts since "How to make your project stand out from the graveyard" (2 days earlier). |

## 2. SHACR, read from the paper's own tables

| Source | Reliability | Verified |
|---|---|---|
| https://arxiv.org/html/2606.22312v1 (Marghalani, Aljoby, Arslan, 21 Jun 2026) | Medium (preprint) | **Table X:** SHACR zero-shot P 0.78, R 0.80, F1 0.79, Acc 0.81. **Table XII:** YAML-only Claude Sonnet 4 (claude-sonnet-4-20250514) F1 0.59 (Exp 1), 0.72 (3-shot), 0.66 (7-shot); Gemini 2.5 Flash 0.67 / 0.67 / 0.70; SHACR few-shot F1 0.84 / 0.95. **Table XI:** per-class recall, zero-shot: logical 0.89, **semantic 0.52**, physical 0.77. **Table VII:** 70 apartments, 203 rules, 88 conflicted rules; conflicts by class 38 / 31 / 19. **Table XIII:** IoTC2 F1 0.54, VISCR 0.49 (both reimplemented). Validate = "re-executes a targeted conflict-detection query scoped to the two rules", which returns `isResolved`. Rules were taken from HA and SmartThings sources and adapted. |
| Paper inconsistencies, flagged by me | n/a | 63 scenarios vs 88 class instances; physical 19 vs 26 implied; micro-F1 0.78 vs 0.71; Gemini Exp 1 and Exp 2 rows are identical. **Cite with these caveats.** Repo: https://github.com/Aljoby/SHACR. **License not verified.** |

## 3. Home Assistant semantics (official docs)

| Source | Reliability | Key facts used |
|---|---|---|
| https://www.home-assistant.io/triggers/state/ | High | `for` = time the new state must remain unchanged. A `to` list restarts the timer on a change. Attribute-only changes are ignored when `from`/`to` is set. Timers reset on restart or reload. |
| https://www.home-assistant.io/triggers/numeric_state/ | High | Fires only on crossing a threshold. Does not re-fire while the value stays on the same side. `for` requires the value to stay within range. |
| https://www.home-assistant.io/docs/automation/how-automations-react-to-changes/ | High | Triggers react to changes, not states. Setting the same state produces no event. **No ordering guarantee is documented for cascades.** |
| https://www.home-assistant.io/docs/automation/modes/ | High | `single` ignores a new start while running. `restart` stops the current run, including a running delay or wait, and restarts only if the conditions are met. `queued` and `parallel` take a `max`. |
| https://www.home-assistant.io/docs/automation/condition/ | High | A condition is checked once, at trigger time. |
| https://www.home-assistant.io/building-blocks/delay/ ; https://www.home-assistant.io/building-blocks/wait_for_trigger/ | High | Delay formats. A wait reacts only to changes after it starts. |
| https://www.home-assistant.io/integrations/template/ | High (partial read) | State-based template entities update as soon as referenced data updates. Trigger-based ones do not. |
| https://www.home-assistant.io/integrations/input_boolean/ ; https://www.home-assistant.io/integrations/input_number/ | High | Helper services such as `turn_on`, `set_value`. |
| https://contributors.home-assistant.io/core/internals/rest-api/ (redirect from developers.home-assistant.io/docs/api/rest/) | High | `POST /api/states` "only changes what Home Assistant shows". `POST /api/services/<domain>/<service>` returns the changed states. `GET /api/history/period`. |
| https://www.home-assistant.io/actions/automation.trigger/ | High | `skip_condition` defaults to true. |
| https://home-assistant.io/blog/2024/10/02/release-202410/ | Medium (via search) | 2024.10 introduced plural keys and renamed `platform` to `trigger`; the old syntax is still supported. |

## 4. Problem evidence: lux feedback (community)

**Reliability for all four threads: Low.** These were seen through search summaries only. **Open and read each thread before linking it in the product or video.**

| Thread |
|---|
| https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267 |
| https://community.home-assistant.io/t/motion-sensor-and-too-high-lux-after-light-got-on-and-off/125452 |
| https://community.home-assistant.io/t/how-to-stop-a-motion-feedback-loop-triggering-a-light-when-its-turned-off/437217 |
| https://community.home-assistant.io/t/help-solution-for-unstable-morning-light-sensor-automation-trigger/757182 |

Other related sources:

| Source | Reliability | Notes |
|---|---|---|
| https://robweber.github.io/automation/hardware/smarthome/fun_with_light_sensors | Low | The author designed around exactly this feedback loop. |
| https://www.home-assistant.io/integrations/illuminance/ | Medium | Illuminance triggers and conditions. |

## 5. Kiro documentation (re-read today)

| Source | Reliability | Verified |
|---|---|---|
| https://kiro.dev/docs/specs/ , /feature-specs/ , /quick-spec/ , /best-practices/ | High | Specs live in `.kiro/specs/`. Files: `requirements.md` (or `bugfix.md`), `design.md`, `tasks.md`. EARS: `WHEN … THE SYSTEM SHALL …`. **The `tasks.md` on-disk format is undocumented.** |
| https://kiro.dev/docs/specs/correctness/ | High | PBT is an IDE-only feature, optional by default. **No library or language is named.** |
| https://kiro.dev/docs/hooks/ , /types/ , /examples/ , /management/ | High | Schema `version: "v1"`, `hooks[]` with `name`, `trigger`, `matcher`, `action` (`command`/`agent`), `timeout`, `enabled`. Literal triggers: `PostFileSave`, `Stop`, `PreToolUse`, `PostToolUse`, `SessionStart`, `SessionEnd`, `SubagentStop`, `PreCompact`, `PostCompact`, `PermissionRequest`, `Manual`. **The identifiers for File Create/Delete, Prompt Submit and Task triggers are undocumented.** |
| https://kiro.dev/docs/custom-agents/ , /configuration-reference/ | High | Agents live in `.kiro/agents/<name>.json` or `.md`. Fields include `tools` and `resources`. Steering is loaded only when it is listed in `resources`. |
| https://kiro.dev/docs/steering/ | High | `inclusion`: `always` / `fileMatch` (+`fileMatchPattern`) / `manual` / `auto` (+`name`, `description`). |
| https://kiro.dev/changelog/ (page 1) | High | Only one entry after 25 Nov: GPT 6 Luna preview for Enterprise (27 Nov). |

## 6. Carried over from earlier phases (not re-verified today)

| Source | Reliability |
|---|---|
| Automation Test Kit: https://github.com/N4S4/homeassistant-automation-testkit | High (fetched earlier today) |
| HA testing docs: https://www.home-assistant.io/docs/automation/testing/ | High (fetched earlier today) |
| ha-mcp tool names: https://github.com/homeassistant-ai/ha-mcp | High (fetched earlier today) |
| fast-check model-based testing: https://fast-check.dev/docs/advanced/model-based-testing/ | Medium (via search summary) |
| Open Home Foundation "2M+ installations" | Low–Medium (via search) |
| ha-automation-backtest | **Low, and could not be re-found. Do not cite.** |

## 7. Limitations of this readiness audit

1. No validation, benchmark or performance figure exists yet. Every such table is a template.
2. Person-hour availability is assumed, in three scenarios. The team must confirm its own.
3. Effort estimates are judgements, not measurements.
4. Community threads were seen only through search summaries.
5. The SHACR numbers come from page text returned by the fetch tool. Check them against the PDF before final citation.
6. The "seemingly incompatible" framing of the Frankenstein pitch is a positioning judgement, not a fact.
