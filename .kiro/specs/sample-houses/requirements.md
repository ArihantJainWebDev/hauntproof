# Requirements Document

## Introduction

The sample-houses feature is P0-11 in `docs/planning/04_FINAL_MVP_SCOPE_AND_TIME_BUDGET.md` and §4 of `docs/planning/03_FINAL_TECHNICAL_ARCHITECTURE.md`. It authors two fixture houses that the whole product is demonstrated and tested on:

- **Hollow House** (`fixtures/samples/hollow-house/`): a haunted house with 12 to 25 automations (MWP-1a). It contains the two P0 ghosts of MWP-6, the lux feedback loop and the motion-light premature-off ghost (`single` mode with a `delay`), plus realistic distractor automations that cause no ghost.
- **Quiet House** (`fixtures/samples/quiet-house/`): the control. It has the same rooms, with correct hysteresis and a correct motion-light pattern, and must produce 0 ghosts (MWP-6).

Each house has `automations.yaml`, `house.ears` and `layout.json`. The feature also adds `fixtures/samples/expected.json` (the expected ghosts, marked "expected, not yet verified" until the explorer M4 exists), `fixtures/samples/SOURCES.md` (forum provenance for each ghost pattern), `fixtures/samples/README.md` (every chosen number listed as an assumption), enables the two skipped checks in `packages/engine/test/parse/hollowHouse.test.ts`, and adds fixture checks under `packages/engine/test/`.

The current placeholder in `fixtures/samples/hollow-house/` (3 automations) is replaced. Its `house.ears` does not parse with the M5 grammar (for example `WHILE binary_sensor.living_room_motion IS on, light.living_room SHALL be on.`).

Sources: `02` §4 (MWP-1, MWP-5, MWP-6, MWP-7, MWP-9, MWP-10), §6 (EARS patterns), §8 (claims policy); `03` §2 (counterfactual), §3.1 (supported subset), §3.2 (semantics), §3.3 (environment defaults), §3.4 (explorer commands and budget), §3.6 (fix templates), §4 (sample houses); `04` P0-11; `07` §2 and §5; `docs/planning/SOURCES.md` §4; `.kiro/steering/product.md`, `limitations.md`, `ha-semantics.md`; `packages/engine/src/types.ts` (`Layout`, `Area`); `.kiro/specs/temporal-simulator/design.md` (R-26 initial states, R-27 command mapping); `.kiro/specs/house-spec-and-monitors/requirements.md` (grammar, Known_Entities, Fixed_State_Domain, Stability, Invariant, Response and Oscillation_Monitor rules); `apps/web/src/samples.ts`; `apps/web/src/features/landing/Landing.tsx`; `apps/web/e2e/*.spec.ts`; `packages/engine/test/parse/hollowHouse.test.ts`.

Constraints:
- Files are created or changed only under `fixtures/samples/**`, `.kiro/specs/sample-houses/**`, `packages/engine/test/parse/hollowHouse.test.ts`, and new test files under `packages/engine/test/`. This feature does not edit `packages/engine/src/sim/`, `packages/engine/src/parse/`, `packages/engine/src/spec/`, `packages/engine/src/types.ts` or `apps/web/`.
- Claims policy (`02` §8, `limitations.md`): no fixture, provenance note or expected-ghost entry uses the word "safe" or states a number that is not reproducible from the repo. MWP-6 timing (≤10 s) is not claimed.
- **Presence_Constraint (no group semantics).** The temporal simulator has no group semantics: its `Presence(person)` command writes `person.<name>`, and nothing updates a `group.*` entity (`.kiro/specs/temporal-simulator/design.md` R-27, D-2). Both Sample_Houses therefore express presence only with `person.*` entities. No Automations_File trigger, condition or action target and no House_Spec_File sentence in either house references a `group.*` entity. Requirement 2 criterion 12, Requirement 10 criterion 7 and Requirement 13 criterion 14 apply this constraint.
- No explorer-based ghost-finding test is part of this feature, because the explorer (M4) does not exist yet. Whether the explorer finds the expected ghosts is checked later by P0-13 (golden regression). The one exception is the scripted simulator smoke test of Requirement 15: it runs the simulator and the environment model (M3, now built) on fixed commands with a fixed seed, to show that the fixtures contain the two ghost mechanisms. It is not an explorer search and does not change the Expected_Status.

Dependencies and assumptions:
- **D-1 (M4 not built; M3 built after the expectations were written).** The expected ghosts are derived by hand from the semantics in `03` §3.2 and §3.3, the environment defaults (contribution 350 lx, report interval 2 s, deadband 5 lx, ambient dark 5 lx / dusk 80 lx / day 600 lx) and the explorer commands and budget in `03` §3.4 (300 runs, at most 20 commands). They are expectations, not results. The environment model (M3) now exists and is used only by the scripted smoke test of Requirement 15; the explorer (M4) is still not built, so the Expected_Status does not change.
- **D-2 (command mapping, R-27).** `Motion(area)` sets every `motionSensors` entity of the area; `Presence(person)` sets `person.<name>` to `home`/`not_home`; `Door(entityId)` sets the entity to `on` (open) or `off` (closed); `ManualToggle(light)` flips a light; `SetAmbient(area, level)` changes ambient lux; `FireOpaque` fires an opaque trigger at any point of a run, so the explorer can start the Opaque_Distractor at any time and any number of times. No command writes a `lock`, `switch`, `input_boolean` or `group` entity.
- **D-3 (initial states, R-26).** `light`, `switch`, `input_boolean` and `binary_sensor` start `off`; `lock` starts `unlocked`; `person` starts `not_home`; other domains, including `sensor` lux entities, start `unknown`. These defaults belong to M2/M3. The fixtures do not set or hard-code an initial state or a starting lux value (D-6).
- **D-4 (web app reads the fixtures, not editable here).** `apps/web/src/samples.ts` discovers every folder under `fixtures/samples/` that has all three files and turns the folder id into the display name (`hollow-house` → "Hollow House"). `Landing.tsx` splits the Hollow House YAML on lines starting with `- id:` and shows the first two blocks as "Rule A: turns the light on" and "Rule B: turns the light off", shows every non-blank line of `house.ears` as a sentence, and highlights `light.living_room` and `sensor.living_room_lux`. The e2e tests load `?sample=hollow-house` and expect the YAML to contain `dark-motion-light`.
- **D-5 (updated Invariant rule, owned by house-spec-and-monitors).** The Invariant (WHILE) monitor of M5 is being changed in the `house-spec-and-monitors` spec, not in this spec: a violation counts only if the forbidden state was entered by an automation-caused write (a simulator step that has a cause), the same rule as for Automation_Flips in Stability sentences. A forbidden state entered by `ManualToggle` or present as an initial state does not count. The Quiet_House expectation of 0 ghosts on the Invariant sentence relies on this change: under the old state-only rule, `Motion(hallway, on)`, `ManualToggle(light.hallway)`, `Advance(30 s)` violates the Invariant in both houses. The matching line in `.kiro/steering/limitations.md` is added with that M5 change, not by this spec.
- **D-6 (initial ambient and lux decided by M3).** The initial ambient level and the starting value of `sensor.living_room_lux` are decided by the M3 owner. The fixtures do not encode them. Expectations that depend on them (Requirement 5 criterion 7) are stated for both a dark start and a non-dark start, and P0-13 checks them.
- **D-7 (no Response window at t=0, owned by house-spec-and-monitors).** The M5 Response monitor opens no window for a trigger that is already true at the Initial_States (house-spec-and-monitors Requirement 15 criterion 2). With the R-26 defaults of D-3 (`person.*` = `not_home`, `lock.front_door` = `unlocked`), the Response trigger `person.alex IS not_home AND person.sam IS not_home` is already true at t=0, so no Response window opens at t=0 and no `unmet_response` ghost arises from the start states, although the lock starts unlocked. A window opens only on a later false→true transition of the trigger. No `initial-states.json` or other initial-state file is needed, consistent with D-6 (M3 decides start states).

## Glossary

- **Fixture_Set**: All files this feature creates under `fixtures/samples/`.
- **Hollow_House**: The fixture folder `fixtures/samples/hollow-house/` with `automations.yaml`, `house.ears` and `layout.json`.
- **Quiet_House**: The fixture folder `fixtures/samples/quiet-house/` with `automations.yaml`, `house.ears` and `layout.json`.
- **Sample_House**: Either the Hollow_House or the Quiet_House.
- **Automations_File**: The `automations.yaml` of a Sample_House.
- **House_Spec_File**: The `house.ears` of a Sample_House.
- **Layout_File**: The `layout.json` of a Sample_House.
- **Expected_Ghosts_File**: `fixtures/samples/expected.json`.
- **Provenance_File**: `fixtures/samples/SOURCES.md`.
- **Assumptions_File**: `fixtures/samples/README.md`, the list of every chosen number in the Fixture_Set and the rules the expectations depend on (Requirement 14).
- **Initial_States**: Each entity's state at virtual time 0, before the first trace step, as defined in house-spec-and-monitors; here they come from the R-26 domain defaults (D-3).
- **Counted_Bad_Interval**: As defined in house-spec-and-monitors: an Invariant bad interval whose entry step into the forbidden state has a `cause` (an Automation_Caused_Write). Only a Counted_Bad_Interval can produce an Invariant violation (D-5).
- **Fixture_Tests**: `packages/engine/test/parse/hollowHouse.test.ts` and the new fixture test files under `packages/engine/test/`, including the Smoke_Test.
- **Parser**: `parseAutomations` from `@hauntproof/engine` (M1). It returns an `IR` with `automations`, `coverage` and `diagnostics`.
- **Spec_Parser**: `parseHouseSpec(text, known)` from `@hauntproof/engine` (M5).
- **Known_Entities**: The value returned by `collectKnownEntities(ir, layout)` from `@hauntproof/engine`: every entity ID in the IR plus every entity ID in the Layout.
- **Layout_Shape**: The structure of `Layout` and `Area` in `packages/engine/src/types.ts`, with the same checks as `parseLayout` in `apps/web/src/samples.ts`: an object with an `areas` array; each area has string `id` and `name`, a `lights` array whose items have a string `entityId` and a number `contributionLux`, and string arrays `luxSensors`, `motionSensors` and `doors`.
- **Supported_Subset**: The P0 constructs of `03` §3.1: `state` triggers (with `entity_id`, `from`, `to`, `for`), `numeric_state` triggers (with `entity_id`, `above`, `below`, `for`); `state`, `numeric_state`, `and`, `or`, `not` conditions; `light.*`, `switch.*`, `input_boolean.*`, `lock.lock`, `lock.unlock` and fixed `delay` actions; modes `single` and `restart`.
- **Opaque_Construct**: A construct outside the Supported_Subset, which the Parser turns into an `Opaque` node and a `CoverageItem`. An opaque trigger or condition is a non-deterministic choice in M4.
- **Opaque_Distractor**: The one Distractor in each Sample_House that has a `template` trigger, which the Parser turns into an Opaque_Construct. It has the same `id` and identical YAML text in both houses.
- **Isolated_Entity**: The entity that the Opaque_Distractor's actions write. No House_Spec_File sentence names the Isolated_Entity, no other automation's trigger or condition references it, and no other automation writes it.
- **Automation_Caused_Write**: A state change of an entity made by a simulator step that has a cause (an automation run), as opposed to an explorer command or an initial state (D-5).
- **Legacy_Syntax**: The keys `trigger:`, `platform:`, `condition:`, `action:` with `service:`.
- **Modern_Syntax**: The keys `triggers:`, `trigger:` (as the trigger type), `conditions:`, `actions:` with `action:`.
- **Lux_Loop_Room**: The area `living_room`, with `light.living_room`, `sensor.living_room_lux` and `binary_sensor.living_room_motion`.
- **Motion_Light_Room**: The area `hallway`, with `light.hallway` and `binary_sensor.hallway_motion`.
- **Ghost_Automation**: An automation of the Hollow_House that takes part in an expected ghost.
- **Distractor**: An automation that is in both Sample_Houses, takes part in no expected ghost, and writes no entity that a House_Spec_File sentence names.
- **Lux_Loop_Ghost**: The expected Hollow_House poltergeist: `dark-motion-light` turns `light.living_room` on, the environment model raises `sensor.living_room_lux` above the off threshold after the report interval, `bright-light-off` turns the light off, the lux falls below the on threshold, and `dark-motion-light` fires again.
- **Premature_Off_Ghost**: The expected Hollow_House phantom: the hallway motion light in `single` mode with a fixed `delay` turns `light.hallway` off while `binary_sensor.hallway_motion` is `on`.
- **Env_Defaults**: The environment model defaults of `03` §3.3: light contribution 350 lx unless the Layout_File sets another value, report interval 2 s, deadband 5 lx, ambient dark 5 lx, dusk 80 lx, day 600 lx.
- **Hysteresis_Threshold**: The Quiet_House off threshold for `light.living_room`, computed as `ambient_max_expected + own_light_contribution + margin` (`03` §3.6).
- **Default_Budget**: The explorer budget of `03` §3.4: 300 runs, at most 20 commands per run, 8 s timeout.
- **Automation_Flip**: A state change of an entity written by an automation run (house-spec-and-monitors glossary). Stability rules and the Oscillation_Monitor count only Automation_Flips.
- **Oscillation_Monitor**: The built-in monitor of house-spec-and-monitors Requirement 16: more than 4 Automation_Flips of one entity within 60 s with no stimulus command in between. It skips every entity that has a Stability sentence.
- **Expected_Status**: The exact string `expected, not yet verified`.
- **Group_Reference**: An occurrence of an entity ID that starts with `group.` (for example `group.family`) in an Automations_File or a House_Spec_File.
- **Smoke_Test**: The scripted simulator smoke test `packages/engine/test/fixtures/smoke.sim.test.ts` (Requirement 15). It runs `simulate` and `runMonitors` on fixed command sequences with a fixed seed. It is not an explorer search.
- **Smoke_Environment**: The environment model returned by `createEnvironmentModel(layout, { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true })` for the house's Layout_File.
- **Smoke_Initial_States**: The initial states the Smoke_Test passes to `simulate` and `runMonitors`: `light.living_room` `off`, `light.hallway` `off`, `binary_sensor.living_room_motion` `off`, `binary_sensor.hallway_motion` `off`, `person.alex` `home`, `person.sam` `home`, `lock.front_door` `unlocked`, and `sensor.living_room_lux` `5` (dark ambient, as the M3 counterfactual helper expects). Every other entity takes the simulator default (D-3). The fixtures do not contain these values (D-6).
- **Lux_Sequence**: The command list `[SetAmbient(living_room, dark), Motion(living_room, on), Advance(60 000 ms)]`.
- **Hallway_Sequence**: The command list `[Motion(hallway, on), Advance(3 000 ms), Motion(hallway, off), Advance(4 000 ms), Motion(hallway, on), Advance(120 000 ms)]` (the S2 pattern: motion on, off at 3 s, on again at 7 s).
- **Presence_Constraint**: The Introduction constraint that both Sample_Houses express presence only with `person.*` entities and contain no Group_Reference, because no simulator command or automation updates a `group.*` entity (temporal-simulator R-27).

## Requirements

### Requirement 1: Fixture files, names and discovery

**User Story:** As a judge or new user, I want both sample houses to appear in the sample selector with readable names, so that I can load the haunted house and its control in one click.

#### Acceptance Criteria

1. THE Fixture_Set SHALL contain `automations.yaml`, `house.ears` and `layout.json` in each of `fixtures/samples/hollow-house/` and `fixtures/samples/quiet-house/`, so that `apps/web/src/samples.ts` lists them as "Hollow House" and "Quiet House".
2. THE Fixture_Set SHALL contain the Expected_Ghosts_File and the Provenance_File directly in `fixtures/samples/`, outside any house folder.
3. THE Hollow_House SHALL replace the placeholder files in `fixtures/samples/hollow-house/` completely.
4. THE Hollow_House Automations_File SHALL start with the line `- id: dark-motion-light`, followed by the `bright-light-off` automation as the second automation, and every automation SHALL start with a line beginning `- id:` at column 1, so that the landing page shows the lux-loop on-rule as Rule A and the off-rule as Rule B (D-4).
5. THE Sample_House Automations_Files SHALL contain no comment lines before the first automation and no comment lines between `- id:` blocks that would split a block (D-4).
6. THE House_Spec_Files SHALL contain no comment lines, because the landing page shows every non-blank line of the Hollow_House House_Spec_File as a sentence (D-4).
7. THE Fixture_Set SHALL be plain UTF-8 text files with LF line endings and a final newline.
8. THE Fixture_Set SHALL contain the Assumptions_File directly in `fixtures/samples/`, outside any house folder (Requirement 14).

### Requirement 2: Supported subset and parse cleanliness

**User Story:** As the explorer's author, I want both houses written in the supported subset plus one isolated unsupported automation, so that the coverage panel has a real item to show and no opaque non-deterministic choice can create an unexpected ghost, especially in the Quiet House.

#### Acceptance Criteria

1. THE Sample_House Automations_Files SHALL use only constructs of the Supported_Subset, except the `template` trigger of the Opaque_Distractor.
2. WHEN a Sample_House Automations_File is parsed by the Parser, THE Parser SHALL return zero Diagnostics with severity `error`.
3. WHEN a Sample_House Automations_File is parsed by the Parser, THE Parser SHALL return an IR whose `coverage.unsupported` contains exactly one CoverageItem, whose `automationId` is the `id` of the Opaque_Distractor, and whose `coverage.supported` is less than `coverage.total`.
4. WHEN a Sample_House Automations_File is parsed by the Parser, THE Parser SHALL return Diagnostics with severity `warning` or `info` only where the Parser emits them for the Opaque_Distractor's `template` trigger (no unknown entity domain, no opaque action, no approximated mode).
5. THE Sample_House Automations_Files SHALL use only the modes `single` and `restart`, written explicitly on every automation.
6. THE Sample_House Automations_Files SHALL contain no custom YAML tag (`!secret`, `!include`, `!include_dir_*`, `!input`, `!env_var`), no template other than the `value_template` of the Opaque_Distractor's trigger, no `choose`, no `if`, no `wait_for_trigger` and no `time` or `sun` trigger or condition.
7. THE Sample_House Automations_Files SHALL use entity domains only from `light`, `switch`, `input_boolean`, `lock`, `binary_sensor`, `sensor`, `person` and `input_number`.
8. THE Sample_House Automations_Files SHALL give every automation an explicit `id` that is unique within the file and an `alias`.
9. THE Sample_House Automations_Files SHALL each contain exactly one Opaque_Distractor, with one `template` trigger, no condition, and only actions on the Isolated_Entity.
10. THE Opaque_Distractor SHALL write an Isolated_Entity of domain `input_boolean` that is outside the Lux_Loop_Room and the Motion_Light_Room and is not `lock.front_door`, so that a `FireOpaque` command at any time cannot affect any House_Spec_File sentence (D-2).
11. THE Opaque_Distractor SHALL set the Isolated_Entity to one fixed state (for example `input_boolean.turn_on`), so that repeated `FireOpaque` commands produce at most one Automation_Flip of the Isolated_Entity per run.
12. THE Sample_House Automations_Files SHALL use `person.*` entities for every presence trigger, presence condition and presence-related action target, and SHALL contain no Group_Reference in any trigger, condition or action target, in both the Hollow_House and the Quiet_House (Presence_Constraint).

### Requirement 3: Automation count and syntax mix

**User Story:** As a judge, I want the Hollow House to look like a real home's configuration, so that the demo shows the tool on a realistic file and not a toy.

#### Acceptance Criteria

1. WHEN the Hollow_House Automations_File is parsed by the Parser, THE Parser SHALL return between 12 and 25 automations inclusive (MWP-1a).
2. WHEN the Quiet_House Automations_File is parsed by the Parser, THE Parser SHALL return between 12 and 25 automations inclusive.
3. THE Sample_House Automations_Files SHALL each contain at least 3 automations in Legacy_Syntax and at least 3 automations in Modern_Syntax (proposal).
4. THE Sample_House Automations_Files SHALL each contain at least 2 automations with mode `single` and at least 2 automations with mode `restart`.
5. THE Sample_House Automations_Files SHALL each contain at least one `state` trigger with `for`, at least one `numeric_state` trigger, at least one `numeric_state` condition and at least one fixed `delay`.
6. WHERE an automation has the same purpose in both Sample_Houses, THE Sample_Houses SHALL use the same `id` for that automation, so that findings and fixes can be compared across houses (proposal).

### Requirement 4: Layout

**User Story:** As a user watching the haunted twin, I want every room and device of the house on the floorplan, so that the replay shows where each step happens.

#### Acceptance Criteria

1. THE Layout_Files SHALL conform to the Layout_Shape.
2. THE Layout_Files SHALL give every light a numeric `contributionLux`, because `parseLayout` in the web app rejects a light without one.
3. THE Layout_Files SHALL contain the area `living_room` with the light `light.living_room` at `contributionLux` 350, `luxSensors` `["sensor.living_room_lux"]` and `motionSensors` `["binary_sensor.living_room_motion"]`.
4. THE Layout_Files SHALL contain the area `hallway` with the light `light.hallway`, no lux sensor, and `motionSensors` `["binary_sensor.hallway_motion"]`.
5. THE Layout_Files SHALL list every light, motion sensor, lux sensor and door sensor that the matching Automations_File references in exactly one area.
6. THE Layout_Files SHALL list `sensor.living_room_lux` as the only lux sensor, so that the lux feedback channel exists in exactly one room (proposal).
7. THE Hollow_House Layout_File and the Quiet_House Layout_File SHALL be identical (proposal: "the same rooms", `03` §4).
8. THE Layout_Files SHALL use area ids that match `^[a-z0-9_]+$` and area names in title case (for example "Living room").

### Requirement 5: Hollow House lux feedback loop

**User Story:** As a judge, I want the Hollow House to contain the lux loop that real users describe, so that the environment model's contribution is visible (MWP-5, MWP-6 (i)).

#### Acceptance Criteria

1. THE Hollow_House Automations_File SHALL contain the automation `dark-motion-light` in mode `single` with a `state` trigger on `binary_sensor.living_room_motion` to `on`, a `numeric_state` trigger on `sensor.living_room_lux` below 50, conditions that `binary_sensor.living_room_motion` is `on` and `sensor.living_room_lux` is below 50, and the action `light.turn_on` on `light.living_room`.
2. THE Hollow_House Automations_File SHALL contain the automation `bright-light-off` with a `numeric_state` trigger on `sensor.living_room_lux` above 300 and the action `light.turn_off` on `light.living_room`.
3. THE Hollow_House SHALL make the off threshold of `bright-light-off` (300 lx) lower than dark ambient plus the light's contribution (5 + 350 = 355 lx under Env_Defaults), and higher than dark ambient (5 lx), so that the light's own contribution crosses the off threshold.
4. THE Hollow_House SHALL make the on threshold of `dark-motion-light` (50 lx) higher than dark ambient (5 lx) plus the deadband (5 lx), so that turning the light off at dark ambient is reported and crosses the on threshold again.
5. THE Hollow_House SHALL contain no automation, other than `dark-motion-light`, `bright-light-off` and the vacancy-off automation of Requirement 8 criterion 3, that writes `light.living_room`.
6. THE Hollow_House SHALL contain no YAML path from `light.living_room` to `sensor.living_room_lux`, so that the Lux_Loop_Ghost depends on the environment model alone (MWP-5b counterfactual).
7. THE Hollow_House SHALL allow the Lux_Loop_Ghost to be reached with at most 6 explorer commands (expected shape: `SetAmbient(living_room, dark)` if the initial ambient chosen by M3 is not dark, `Motion(living_room, on)`, `Advance(30 s)`), so that MWP-7a can hold; this is an expectation under D-1 and D-6, and the Hollow_House fixtures SHALL NOT encode an initial ambient level or a starting lux value.

### Requirement 6: Hollow House motion-light premature-off ghost

**User Story:** As a judge, I want the Hollow House to contain the motion light that turns off on someone who is still in the room, so that the temporal simulator's mode semantics are visible (MWP-6 (ii)).

#### Acceptance Criteria

1. THE Hollow_House Automations_File SHALL contain the automation `hallway-motion-light` in mode `single` with a `state` trigger on `binary_sensor.hallway_motion` to `on` and the actions `light.turn_on` on `light.hallway`, a fixed `delay`, and `light.turn_off` on `light.hallway`.
2. THE Hollow_House SHALL use a `delay` in `hallway-motion-light` that is longer than the Invariant tolerance of Requirement 10 criterion 3 and at most 10 minutes (proposal: 1 minute).
3. THE Hollow_House SHALL contain no automation other than `hallway-motion-light` that writes `light.hallway`.
4. THE Hollow_House SHALL allow the `single`-mode sequence of HA scenario S2 (motion on, motion off, motion on before the delay ends, motion stays on) to turn `light.hallway` off while `binary_sensor.hallway_motion` is `on`.
5. THE Expected_Ghosts_File SHALL state that a shorter sequence also violates the Invariant in the Hollow_House (`Motion(hallway, on)` held on until the delay ends, expected as 2 commands: `Motion(hallway, on)`, `Advance(2 min)`), and that `mode: restart` alone does not remove that sequence, because a held motion sensor makes no new `on` transition.
6. THE Expected_Ghosts_File SHALL record, for the Premature_Off_Ghost, that applying the `restart_mode` fix template of `03` §3.6 is expected to give the re-verification outcome "ghost persists", labelled with the Expected_Status (Requirement 12 criterion 7).

### Requirement 7: Distractor automations

**User Story:** As a judge, I want realistic automations around the two ghosts, so that finding the ghosts is not trivial and the tool shows no false alarms on ordinary rules.

#### Acceptance Criteria

1. THE Sample_Houses SHALL contain the same Distractors, with identical YAML text, in both Automations_Files.
2. THE Distractors SHALL write only entities that no House_Spec_File sentence names.
3. THE Distractors SHALL write none of `light.living_room`, `light.hallway` and `lock.front_door`, except the lock automation of criterion 6.
4. THE Distractors SHALL each be reachable by at least one explorer command (D-2), directly or through a cascade from another automation, unless the Distractor is documented in the design as deliberately dormant.
5. THE Distractors SHALL be shaped so that no entity they write reaches more than 4 Automation_Flips between two consecutive stimulus commands, so that the Oscillation_Monitor reports nothing for them; the design SHALL state this bound per Distractor.
6. THE Sample_Houses SHALL contain one Distractor `lock-when-everyone-leaves` that locks `lock.front_door` when `person.alex` or `person.sam` changes to `not_home` while the other person is `not_home`, as the correct automation behind the Response sentence of Requirement 10 criterion 4.
7. THE Distractors SHALL include at least one motion light in a room other than the Lux_Loop_Room and the Motion_Light_Room that uses the vacancy pattern (motion `on` → light on; motion `off` with `for` → light off), at least one door-driven automation, at least one presence-driven automation, and at least one automation that writes a `switch` or `input_boolean` entity (proposal).
8. THE Distractors SHALL contain no `numeric_state` trigger or condition on `sensor.living_room_lux`.

### Requirement 8: Quiet House living room (hysteresis, no self re-trigger)

**User Story:** As a judge, I want the control house to have the same living-room rules with a correct hysteresis band, so that the lux loop's absence is the result of the fix and not of a missing rule.

#### Acceptance Criteria

1. THE Quiet_House SHALL contain the automation `bright-light-off` with a `numeric_state` trigger on `sensor.living_room_lux` above the Hysteresis_Threshold of 1000 lx, computed as day ambient 600 lx + `light.living_room` contribution 350 lx + a chosen margin of 50 lx.
2. THE Quiet_House SHALL contain the automation `dark-motion-light` with a single `state` trigger on `binary_sensor.living_room_motion` to `on`, a `numeric_state` condition on `sensor.living_room_lux` below 50, and the action `light.turn_on` on `light.living_room`, and no `numeric_state` trigger on `sensor.living_room_lux`, so that a fall in lux caused by the light turning off cannot start the automation.
3. THE Sample_Houses SHALL each contain the automation `living-room-vacant-off` with a `state` trigger on `binary_sensor.living_room_motion` to `off` with `for` of at least 2 minutes and the action `light.turn_off` on `light.living_room`.
4. THE Provenance_File and the design SHALL state that the margin of 50 lx is a chosen number, not a measurement, and that under Env_Defaults the Quiet_House `bright-light-off` cannot fire while the ambient level is at most 600 lx.
5. THE Quiet_House SHALL contain no automation other than those of criteria 1 to 3 that writes `light.living_room`.
6. THE design SHALL state the accepted trade-off of criterion 2: when `binary_sensor.living_room_motion` is already `on` as the ambient level falls from dusk to dark, the Quiet_House `dark-motion-light` turns `light.living_room` on only at the next motion `on` transition.
7. THE Layout_Files of both Sample_Houses SHALL give the area `living_room` exactly one light, `light.living_room`, with `contributionLux` 350, because the Hysteresis_Threshold of criterion 1 (1000 lx) holds only for that single contribution (600 + 350 = 950 < 1000); a second living-room light would need a higher threshold.
8. THE Quiet_House `bright-light-off` off threshold SHALL be greater than day ambient (600 lx) plus the sum of the `contributionLux` values of all lights in the `living_room` area of the Quiet_House Layout_File.

### Requirement 9: Quiet House hallway (vacancy pattern)

**User Story:** As a judge, I want the control house's hallway light to stay on while someone is there, so that the motion-light ghost's absence is real.

#### Acceptance Criteria

1. THE Quiet_House SHALL contain the automation `hallway-motion-light` in mode `restart` with a `state` trigger on `binary_sensor.hallway_motion` to `on` and the single action `light.turn_on` on `light.hallway` (the vacancy pattern: motion `on` → light on; motion `off` for 1 minute → light off).
2. THE Quiet_House SHALL contain the automation `hallway-vacant-off` with a `state` trigger on `binary_sensor.hallway_motion` to `off` with `for` of at least 1 minute and the action `light.turn_off` on `light.hallway`.
3. THE Quiet_House SHALL contain no automation other than those of criteria 1 and 2 that writes `light.hallway`.
4. THE Quiet_House SHALL turn `light.hallway` off through an automation only after `binary_sensor.hallway_motion` has been `off` for the `for` duration, so that no automation turns the hallway light off while the Invariant guard of Requirement 10 criterion 3 holds.
5. THE design SHALL record that the Quiet_House expectation of 0 Invariant violations relies on the updated Invariant rule of D-5, under which a `light.hallway` `off` state entered by `ManualToggle` or present as an initial state is not a violation.

### Requirement 10: House specs

**User Story:** As a user, I want each house to come with a short house spec in the three supported EARS patterns, so that I see what "haunted" means for this house and both houses are judged by the same rules.

#### Acceptance Criteria

1. THE House_Spec_Files SHALL use only the three patterns of `02` §6: `THE HOUSE SHALL NOT <entity> FLIP MORE THAN <n> TIMES IN <duration>`, `WHILE <cond> THE HOUSE SHALL NOT <entity> IS <state> FOR LONGER THAN <duration>`, and `WHEN <cond> THE HOUSE SHALL <entity> IS <state> WITHIN <duration>`, one sentence per line.
2. THE House_Spec_Files SHALL contain the Stability sentence `THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute`.
3. THE House_Spec_Files SHALL contain the Invariant sentence `WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds`.
4. THE House_Spec_Files SHALL contain the Response sentence `WHEN person.alex IS not_home AND person.sam IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes`.
5. THE Hollow_House House_Spec_File and the Quiet_House House_Spec_File SHALL be identical, so that the Quiet_House shows 0 ghosts against the same rules.
6. THE House_Spec_Files SHALL name only entities in the Known_Entities of the matching house, only Valid_States of each Fixed_State_Domain (`light`/`binary_sensor`: `on`, `off`; `lock`: `locked`, `unlocked`; `person`: `home`, `not_home`), and only entities that an explorer command or an automation can change (D-2).
7. THE House_Spec_Files of both Sample_Houses SHALL use `person.*` entities for presence and SHALL contain no Group_Reference, as required by the Presence_Constraint (the `Presence` command writes `person.<name>` and nothing updates `group.*`, temporal-simulator R-27, D-2).
8. THE House_Spec_Files SHALL contain no Invariant or Response sentence on `light.living_room`, because ambient light alone can keep `light.living_room` off while motion is on, by design, in both houses.
9. WHEN a Sample_House House_Spec_File is parsed by the Spec_Parser with the Known_Entities of the same house, THE Spec_Parser SHALL return zero Diagnostics with severity `error` and one Monitor per sentence.
10. THE design SHALL include a written bound argument showing that, in the Quiet_House under the Default_Budget and Env_Defaults, `light.living_room` cannot reach more than 10 Automation_Flips within any 60-second window, including sequences that use `ManualToggle`, `SetAmbient`, `FireOpaque` and repeated `Motion` commands.

### Requirement 11: Ghost provenance

**User Story:** As a judge, I want each ghost linked to a real Home Assistant community thread, so that I can check that the problem is real and not invented for the demo.

#### Acceptance Criteria

1. THE Provenance_File SHALL list, for the Lux_Loop_Ghost and for the Premature_Off_Ghost, at least one public Home Assistant community thread that describes the pattern.
2. WHEN a thread is listed in the Provenance_File, THE Provenance_File SHALL record its exact URL, its title as shown on the page, the date of the post that describes the pattern, the date the page was opened and checked, and a one-sentence paraphrase of the matching content.
3. THE Provenance_File SHALL list only threads that were opened and read during this feature's tasks and whose content matches the ghost pattern; a URL from a search summary alone SHALL NOT be listed as provenance.
4. IF no matching thread is found for a ghost pattern, THEN THE Provenance_File SHALL state "No verified thread found" for that ghost, and THE Expected_Ghosts_File SHALL carry an empty `sources` list for that ghost.
5. THE Provenance_File SHALL record each candidate thread from `docs/planning/SOURCES.md` §4 that was opened, with the verdict "matches", "related, different mechanism" or "does not match".
6. THE Provenance_File SHALL paraphrase thread content and quote at most 30 consecutive words from any one thread.

### Requirement 12: Expected ghosts file

**User Story:** As the author of the golden regression (P0-13), I want the expected ghosts written down before the explorer exists, so that the later run is checked against a pre-registered expectation.

#### Acceptance Criteria

1. THE Expected_Ghosts_File SHALL be valid JSON with a top-level `schemaVersion` of 1, a top-level `status` equal to the Expected_Status, and a `houses` object with the keys `hollow-house` and `quiet-house`.
2. THE Expected_Ghosts_File SHALL give each house an `expectedGhosts` array whose entries each have `id` (string), `ghostClass` (one of `poltergeist`, `phantom`, `runaway`, `unmet_response`), `monitorSentence` (a sentence of that house's House_Spec_File, character for character), `involvedAutomationIds` (ids present in that house's Automations_File), `mechanism` (plain-language string), `sources` (URLs listed in the Provenance_File) and `status` equal to the Expected_Status.
3. THE Expected_Ghosts_File SHALL list exactly two ghosts for `hollow-house`: the Lux_Loop_Ghost as `poltergeist` on the Stability sentence with `involvedAutomationIds` `["dark-motion-light", "bright-light-off"]`, and the Premature_Off_Ghost as `phantom` on the Invariant sentence with `involvedAutomationIds` `["hallway-motion-light"]`.
4. THE Expected_Ghosts_File SHALL list zero ghosts for `quiet-house`, and SHALL give `quiet-house` an `assumptions` array of strings that includes the dependency on the updated Invariant rule of D-5 (only an Automation_Caused_Write into the forbidden state counts).
5. THE Expected_Ghosts_File SHALL state no timing, run count, seed result or performance number as a result; WHERE a seed or budget is named, THE Expected_Ghosts_File SHALL label it as the planned check (seed 42, Default_Budget) and not as an outcome.
6. THE Expected_Ghosts_File SHALL contain no use of the word "safe".
7. THE Expected_Ghosts_File SHALL give the Premature_Off_Ghost entry an `expectedFixOutcomes` array with one entry whose `template` is `restart_mode`, whose `expectedReverification` is `ghost persists`, and whose `status` is the Expected_Status.
8. THE Expected_Ghosts_File SHALL give the Premature_Off_Ghost entry a `notes` string stating that a "turn off when motion clears" fix template is planned for M7 and does not exist yet; THE Expected_Ghosts_File SHALL list no expected outcome for that planned template.

### Requirement 13: Fixture tests

**User Story:** As a developer, I want CI to check that the fixtures stay parseable and consistent, so that a later edit cannot silently break the demo.

#### Acceptance Criteria

1. THE Fixture_Tests SHALL change the two `it.skip` checks in `packages/engine/test/parse/hollowHouse.test.ts` to `it`, and SHALL load the real Hollow_House Automations_File from disk instead of an inline string.
2. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that the Hollow_House Automations_File parses to between 12 and 25 automations inclusive.
3. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that each Sample_House Automations_File parses with zero error Diagnostics, with exactly one CoverageItem in `coverage.unsupported` whose `automationId` is the Opaque_Distractor's `id`, and with `coverage.supported` less than `coverage.total`.
4. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that each Sample_House House_Spec_File, parsed by the Spec_Parser with `collectKnownEntities(ir, layout)` of the same house, returns zero error Diagnostics and one Monitor per non-blank line.
5. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that each Layout_File conforms to the Layout_Shape and lists every light, motion sensor, lux sensor and door sensor referenced by the matching Automations_File.
6. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that the Expected_Ghosts_File has the schema of Requirement 12, that every `status` equals the Expected_Status, that every `monitorSentence` is a line of the matching House_Spec_File, that every `involvedAutomationIds` entry is an automation id of the matching Automations_File, that every `sources` URL appears in the Provenance_File, and that `quiet-house` has zero ghosts.
7. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that the Hollow_House and Quiet_House House_Spec_Files are identical and that their Layout_Files are equal as parsed JSON.
8. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that the Hollow_House Automations_File starts with `- id: dark-motion-light` and that its second automation is `bright-light-off` (D-4).
9. THE Fixture_Tests SHALL contain no test that runs the explorer or claims that the explorer finds or does not find a ghost; the only test that runs the simulator is the Smoke_Test of Requirement 15, which reports Hauntproof output for fixed command sequences.
10. THE Fixture_Tests SHALL import only from the public `@hauntproof/engine` entry point or the engine `src/index.ts`, and SHALL read fixtures with paths resolved from the test file's location.
11. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that every `warning` or `info` Diagnostic of each Sample_House Automations_File belongs to the Opaque_Distractor's `template` trigger.
12. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that the Isolated_Entity of each Sample_House is not named in the House_Spec_File, is not referenced by a trigger or condition of any other automation, and is written by no other automation.
13. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that the Premature_Off_Ghost entry of the Expected_Ghosts_File has the `expectedFixOutcomes` and `notes` of Requirement 12 criteria 7 and 8, and that `quiet-house` has the `assumptions` entry of Requirement 12 criterion 4.
14. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL scan the Hollow_House and Quiet_House Automations_Files and the Hollow_House and Quiet_House House_Spec_Files for Group_References and SHALL fail, naming the file and line, if any Group_Reference is found (Presence_Constraint).
15. WHEN the Fixture_Tests run, THE Fixture_Tests SHALL assert that the `living_room` area of each Layout_File has exactly one light, `light.living_room` with `contributionLux` 350, and that the `above` value of the Quiet_House `bright-light-off` `numeric_state` trigger on `sensor.living_room_lux` is greater than 600 plus the sum of the `contributionLux` values of the `living_room` lights (Requirement 8 criteria 7 and 8).

### Requirement 14: Assumptions file

**User Story:** As a judge or reviewer, I want every number chosen for the sample houses listed in one place with where it comes from, so that I can tell chosen values from verified results.

#### Acceptance Criteria

1. THE Assumptions_File SHALL list, each marked as a chosen assumption, the `contributionLux` of every light in the Layout_Files: `light.living_room` 350, `light.hallway` 300, `light.bedroom` 200, `light.kitchen` 300 and `light.porch` 150, and SHALL state that only the `living_room` value enters an expectation.
2. THE Assumptions_File SHALL list the 50 lx margin as a chosen number, not a measurement, and SHALL give the Quiet_House 1000 lx off threshold as the derivation 600 lx day ambient + 350 lx own light contribution + 50 lx margin, valid only while the `living_room` area has exactly one light with `contributionLux` 350 (Requirement 8 criteria 7 and 8).
3. THE Assumptions_File SHALL list the Hollow_House 300 lx off threshold and the 50 lx on threshold as chosen numbers, with the reasoning of Requirement 5 criteria 3 and 4 (5 < 300 < 5 + 350 = 355; 50 > 5 + 5).
4. THE Assumptions_File SHALL list as chosen numbers the Hollow_House hallway `delay` of 1 minute and the Quiet_House hallway clear time (`for`) of 1 minute.
5. THE Assumptions_File SHALL list as chosen numbers the House_Spec_File values: 10 flips in 1 minute (Stability), 5 seconds (Invariant tolerance) and 2 minutes (Response deadline).
6. THE Assumptions_File SHALL state that the Quiet_House 0-ghost expectation on the Invariant sentence depends on the Counted_Bad_Interval rule of D-5, and that no Response window opens at t=0 under the R-26 defaults (D-7).
7. THE Assumptions_File SHALL state that every expectation is hand-derived under D-1 with the Expected_Status, SHALL state no timing, run count or seed result as an outcome, SHALL make no claim that a ghost is found or absent, and SHALL contain no use of the word "safe".

### Requirement 15: Scripted simulator smoke test

**User Story:** As a teammate waiting for the explorer (M4), I want a scripted simulation of both houses on fixed commands, so that I know the fixtures really contain the two ghost mechanisms, and the Quiet House really lacks them, before M4 exists.

#### Acceptance Criteria

1. THE Smoke_Test SHALL run `simulate(ir, commands, { seed: 42, layout, initialStates, environment })` with a fixed command list and the fixed seed 42, and SHALL NOT run the explorer or generate commands.
2. THE Smoke_Test SHALL import only public exports of the engine entry point (`@hauntproof/engine` or `packages/engine/src/index.ts`): `parseAutomations`, `collectKnownEntities`, `parseHouseSpec`, `createEnvironmentModel`, `DEFAULT_ASSUMPTIONS`, `simulate` and `runMonitors`, plus their types; it SHALL read fixtures with paths resolved from the test file's location.
3. THE Smoke_Test SHALL build the environment as the Smoke_Environment for the house under test, and SHALL fail with the returned error if `createEnvironmentModel` does not return `ok`.
4. THE Smoke_Test SHALL pass the Smoke_Initial_States to both `simulate` and `runMonitors`, and THE design SHALL document the chosen values and why they are supplied by the test (the fixtures do not encode initial states, D-6).
5. WHEN the Lux_Sequence is simulated on the Hollow_House, THE Smoke_Test SHALL assert that `light.living_room` has more than 4 Automation_Flips in the trace.
6. WHEN the Lux_Sequence is simulated on the Hollow_House, THE Smoke_Test SHALL run `runMonitors` with the Monitors parsed from the Hollow_House House_Spec_File (Spec_Parser with Known_Entities), the trace and the Smoke_Initial_States, and SHALL assert that at least one violation's sentence names `light.living_room`, without asserting which monitor reports it or a flip count above 4.
7. IF the Lux_Sequence on the Hollow_House shows more than 4 Automation_Flips of `light.living_room` but `runMonitors` reports no violation naming `light.living_room`, THEN THE Smoke_Test SHALL fail, and the result SHALL be reported as a finding with the observed flip count and flip times.
8. WHEN the Hallway_Sequence is simulated on the Hollow_House, THE Smoke_Test SHALL assert that the trace has a step with a `cause` that sets `light.hallway` to `off` at a time when `binary_sensor.hallway_motion` is `on`.
9. WHEN the Hallway_Sequence is simulated on the Hollow_House, THE Smoke_Test SHALL run `runMonitors` with the Hollow_House Monitors, the trace, the Smoke_Initial_States and an observation time equal to the final simulated time, and SHALL assert that a violation is reported for the Invariant sentence `WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds`.
10. WHEN the Lux_Sequence is simulated on the Quiet_House, THE Smoke_Test SHALL assert that `light.living_room` has at most 1 Automation_Flip in the trace.
11. WHEN the Lux_Sequence or the Hallway_Sequence is simulated on the Quiet_House, THE Smoke_Test SHALL run `runMonitors` with the Quiet_House Monitors, the trace, the Smoke_Initial_States, the default options (built-in oscillation monitor enabled) and an observation time equal to the final simulated time, and SHALL assert that no violation is reported.
12. THE Smoke_Test SHALL log, for every run, the observed Automation_Flip times and new states of `light.living_room` and `light.hallway` and every reported violation's sentence and step index.
13. THE Smoke_Test SHALL describe its results as Hauntproof output only, SHALL make no claim that Home Assistant behaves the same way, and SHALL contain no use of the word "safe".
14. THE Smoke_Test SHALL NOT read or change the Expected_Ghosts_File, and every `status` in the Expected_Ghosts_File SHALL remain the Expected_Status, because the Smoke_Test is not the explorer check of P0-13.

## Open Questions

- **Q-10 (unconfirmed proposals, non-blocking).** Some criteria are still marked "(proposal)" because no question covered them: Requirement 3 criteria 3 and 6 (syntax mix, shared ids), Requirement 4 criteria 6 and 7 (one lux sensor, identical layouts), Requirement 6 criterion 2 (1-minute delay) and Requirement 7 criterion 7 (distractor variety). They stay as written unless the team changes them.

The decisions below record the team's answers to Q-1 to Q-9 and are reflected in the criteria above.

### Decisions

- **Q-1 (manual toggles and the Invariant).** Resolved by an M5 change in the `house-spec-and-monitors` spec, not in the fixtures: an Invariant violation counts only if the forbidden state was entered by an Automation_Caused_Write. Recorded as D-5; Requirement 9 criterion 5 and Requirement 12 criterion 4 depend on it. The `limitations.md` line comes with that M5 change.
- **Q-2 (hallway pattern and restart fix).** The Quiet_House uses the vacancy pattern ("motion off for 1 minute → light off", Requirement 9). For the Hollow_House Premature_Off_Ghost, the `restart_mode` fix template is expected to give "ghost persists" (Requirement 6 criterion 6, Requirement 12 criterion 7). A "turn off when motion clears" template is planned for M7 and is only noted, not claimed (Requirement 12 criterion 8).
- **Q-3 (Quiet on-rule).** The Quiet_House `dark-motion-light` has no "lux below 50" trigger (Requirement 8 criteria 2 and 6).
- **Q-4 (Stability threshold).** `THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute` (Requirement 10 criterion 2). The bound argument of Requirement 10 criterion 10 holds for the Default_Budget; a larger user budget can exceed it. The web owner updates the UI text.
- **Q-5 (opaque distractor).** Exactly one Opaque_Distractor with a `template` trigger in both houses, writing only an Isolated_Entity (Requirement 2 criteria 1, 3, 4, 6, 9 to 11; Requirement 13 criteria 3, 11, 12). Coverage is below 100% and the unsupported item is listed.
- **Q-6 (initial ambient and lux).** Decided by M3; the fixtures do not hard-code initial states or a starting lux value (D-3, D-6, Requirement 5 criterion 7).
- **Q-7 (scope).** The benchmark bug set (P1-1 input, `07` §4) and the validation set (P0-12) are out of scope for this spec.
- **Q-8 (scripted check without M4).** Revised by the teammate after M3 was built: the spec now has one scripted simulator smoke test with fixed commands and seed (Requirement 15). It is not an explorer search, reports Hauntproof output only, and does not change the Expected_Status. No explorer-based ghost-finding test is added (Requirement 13 criterion 9).
- **Q-9 (web mocks).** Informational: the web owner was told that `apps/web/src/services/mock/fixtures.ts` uses the old placeholder sentences. This spec does not edit `apps/web`.
- **Q-11 (WHEN already true at t=0).** Settled by M5: no Response window opens for a trigger already true at the Initial_States. Recorded as D-7; no initial-state file is added.
- **Q-12 (assumptions file and the one-light threshold).** All chosen numbers are listed in the Assumptions_File (Requirement 14). The 1000 lx Quiet threshold is tied to exactly one 350 lx living-room light (Requirement 8 criteria 7 and 8) and checked by a fixture test (Requirement 13 criterion 15).

### Pre-check of candidate threads (2026-11-30, informational)

These pages were opened while writing this document. The verification and the Provenance_File entries are still tasks of this feature (Requirement 11); this table does not replace them.

| URL | Title on page | Post date | Verdict for this spec |
|---|---|---|---|
| https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267 | I turn on the lights when the luminance / lux is low but then | 2 Nov 2023 | Matches the Lux_Loop_Ghost. A reply suggests setting the off threshold above what the lights alone can reach (the hysteresis fix). |
| https://community.home-assistant.io/t/motion-sensor-and-too-high-lux-after-light-got-on-and-off/125452 | Motion sensor and too high lux after light got on and off | 8 Jul 2019 | Related, different mechanism: a stale lux reading after the light goes off stops the light from turning on. |
| https://community.home-assistant.io/t/how-to-stop-a-motion-feedback-loop-triggering-a-light-when-its-turned-off/437217 | How to stop a motion feedback loop triggering a light when its turned off | 6 Jul 2022 | Related, different mechanism: the light turning off triggers a PIR, not a lux sensor. Not modelled in P0. |
| https://community.home-assistant.io/t/help-solution-for-unstable-morning-light-sensor-automation-trigger/757182 | Help solution for unstable morning light sensor automation trigger | 7 Aug 2024 | Related, different mechanism: fluctuating daylight; the advice is a `for:` on the `numeric_state` trigger. |
| https://community.home-assistant.io/t/automation-modes-solved/308361 | Automation Modes [Solved] | 16 May 2021 | Matches the Premature_Off_Ghost. A reply explains that with a `delay` in `single` mode, motion during the delay does not stop the light turning off, and recommends `restart` or the two-trigger vacancy pattern. |
| https://community.home-assistant.io/t/trying-to-create-an-automation-with-three-motion-sensors/697980/55 | Trying to create an automation with three Motion sensors | 3 Mar 2024 (post 55) | Matches the Premature_Off_Ghost. Post 55 walks through `single` mode ignoring new motion during the delay, so the light still turns off. |

Content was rephrased for compliance with licensing restrictions.
