# Design Document

## Overview

This feature authors the two fixture houses the whole product is demonstrated and tested on, plus the two cross-house files and the fixture tests. Everything here is **static data and example-based tests**. No runtime code changes: `packages/engine/src/**`, `packages/engine/src/types.ts` and `apps/web/**` are not touched.

Files this design fully specifies:

| Path | Kind | Shared? |
|---|---|---|
| `fixtures/samples/hollow-house/automations.yaml` | YAML (13 automations) | id-shared with Quiet |
| `fixtures/samples/hollow-house/house.ears` | 3 EARS sentences | identical to Quiet |
| `fixtures/samples/hollow-house/layout.json` | Layout | identical to Quiet |
| `fixtures/samples/quiet-house/automations.yaml` | YAML (14 automations) | id-shared with Hollow |
| `fixtures/samples/quiet-house/house.ears` | 3 EARS sentences | identical to Hollow |
| `fixtures/samples/quiet-house/layout.json` | Layout | identical to Hollow |
| `fixtures/samples/expected.json` | expected ghosts | — |
| `fixtures/samples/SOURCES.md` | provenance | — |
| `fixtures/samples/README.md` | assumptions (every chosen number, Req 14) | — |
| `packages/engine/test/parse/hollowHouse.test.ts` | enabled checks | edit |
| `packages/engine/test/fixtures/*.test.ts` | new fixture tests | new |
| `packages/engine/test/fixtures/smoke.sim.test.ts` | scripted simulator smoke test (Req 15) | new |

The current placeholder in `fixtures/samples/hollow-house/` (3 automations, a `house.ears` that does not parse with M5) is replaced completely.

### Why no property-based testing here

The workflow asks whether correctness properties (property-based tests) apply. **They do not for this feature.** This feature produces fixture files (data) and a set of assertions that each check a fixed, hand-authored artifact against the engine's public functions. There is no pure function under test with a "for all inputs X, property P(X) holds" shape: the inputs are two specific files, not a generated space. The engine functions these tests call (`parseAutomations`, `parseHouseSpec`, `collectKnownEntities`) already have their own property suites in `packages/engine/test/parse/` and `packages/engine/test/spec/`. Re-generating automations here would test the parser, not the fixtures. The Testing Strategy below therefore specifies **example-based fixture tests only**, and the Correctness Properties section is intentionally omitted. The `prework` tool was not run, for the same reason.

The expected ghosts are **not** verified here. The explorer (M4) does not exist yet (dependency D-1). Every ghost claim in this document and in `expected.json` is a hand-derived **expectation** labelled as such, to be checked later by P0-13. The environment model (M3) now exists, so one scripted simulator smoke test (Testing Strategy test 8, Req 15) runs both houses on fixed commands with seed 42. It shows that the fixtures contain the two ghost mechanisms, reports Hauntproof output only, and leaves every `expected.json` status at `expected, not yet verified`.

## Architecture

### How the fixtures flow through the system

```mermaid
flowchart LR
  subgraph FIX["fixtures/samples/"]
    HY["hollow-house/automations.yaml"]
    HE["hollow-house/house.ears"]
    HL["hollow-house/layout.json"]
    QY["quiet-house/automations.yaml"]
    QE["quiet-house/house.ears"]
    QL["quiet-house/layout.json"]
    EX["expected.json"]
    SRC["SOURCES.md"]
    RDM["README.md (assumptions)"]
  end
  subgraph ENGINE["@hauntproof/engine (unchanged)"]
    PA["parseAutomations → IR"]
    CK["collectKnownEntities(ir, layout)"]
    PH["parseHouseSpec(text, known) → HouseSpec"]
  end
  subgraph WEB["apps/web (unchanged)"]
    SMP["samples.ts (folder discovery, parseLayout)"]
    LND["Landing.tsx (first two blocks, ears lines)"]
  end
  subgraph TEST["packages/engine/test"]
    HH["parse/hollowHouse.test.ts (enabled)"]
    NF["fixtures/*.test.ts (new)"]
  end
  HY --> PA --> CK --> PH
  HE --> PH
  HL --> CK
  HY --> SMP --> LND
  HE --> LND
  HL --> SMP
  HY --> NF
  HE --> NF
  HL --> NF
  EX --> NF
  SRC --> NF
  HY --> HH
```

### Design decisions and rationale

- **D-A Identical layout and identical house spec across the two houses** (Req 4.7, 10.5). The Quiet House is a control: it must differ from the Hollow House only in automation logic, never in rooms or rules. The fixture tests assert byte/JSON equality.
- **D-B Shared automation ids** (Req 3.6). Every automation with the same purpose uses the same `id` in both houses, so a finding on `hallway-motion-light` in Hollow maps to the same id in Quiet. The two houses differ only in the bodies of `dark-motion-light`, `bright-light-off`, `hallway-motion-light`, and in the Quiet-only `hallway-vacant-off`.
- **D-C One opaque distractor, isolated** (Req 2.9–2.11, 7). `night-mode-sync` has a single `template` trigger (the only construct outside the supported subset) and writes only `input_boolean.night_mode`, which no spec sentence names and no other automation reads or writes. This gives the coverage panel a real unsupported item while guaranteeing a `FireOpaque` command cannot touch any monitored entity.
- **D-D No initial states encoded** (D-3, D-6, D-7, Req 5.7). The fixtures never set a starting state or a starting lux value. The simulator's domain defaults (R-26) and the explorer's `SetAmbient` decide them. No `initial-states.json` is added: the Response sentence needs none, because M5 opens no Response window for a trigger already true at t=0 (D-7).
- **D-G One living-room light, tied to the Quiet threshold** (Req 8.7, 8.8, 13.15). The 1000 lx Quiet off threshold is valid only while `living_room` has exactly one light at 350 lx (600 + 350 = 950 < 1000). A fixture test pins both facts so that adding a living-room light without raising the threshold fails CI.
- **D-E Presence only through `person.*`** (Presence_Constraint, Req 2.12, 10.7). The simulator has no group semantics (`Presence` writes `person.<name>`, R-27). No automation or spec sentence references a `group.*` entity. A dedicated test scans for `group.` references.
- **D-F The Quiet House relies on the updated Invariant rule** (D-5). A `light.hallway` `off` state that was entered by `ManualToggle` or an initial state does not count as an Invariant violation; only an automation-caused write does. This is owned by the `house-spec-and-monitors` spec, not by this feature.

## Components and Interfaces

### Engine functions consumed (public, unchanged)

- `parseAutomations(text: string): IR` — returns `{ automations, coverage, diagnostics }`. Used by the parse fixture tests. A `template` trigger maps to an `Opaque` trigger node (`parse/triggers.ts`: unsupported trigger type → `opaque("unsupported trigger type: template")`), which adds exactly one `CoverageItem` to `coverage.unsupported` (`automationId: "night-mode-sync"`) and **emits no diagnostic of its own**. All other constructs are in the supported subset, use recognised entity domains, and use mode `single`/`restart`, so the parser emits zero `error`, `warning` or `info` diagnostics for them.
- `collectKnownEntities(ir: IR, layout?: Layout): KnownEntities` — union of IR entity ids and layout entity ids, sorted and de-duplicated. Used to validate each house spec against its own house.
- `parseHouseSpec(text: string, known: KnownEntities): HouseSpec` — returns `{ monitors, diagnostics }`. Each non-blank line becomes one `Monitor` when it is clean. The three sentences produce a `Stability`, an `Invariant` and a `Response` monitor respectively.

### Web interfaces the fixtures must satisfy (unchanged, D-4)

- `apps/web/src/samples.ts`: discovers every `fixtures/samples/*/` folder that has `automations.yaml`, `house.ears` and `layout.json`; maps `hollow-house` → "Hollow House", `quiet-house` → "Quiet House". `parseLayout` requires each light to carry a numeric `contributionLux`.
- `apps/web/src/features/landing/Landing.tsx`: splits the Hollow House YAML on lines starting with `- id:` and renders the first block as "Rule A" (turns the light on) and the second as "Rule B" (turns the light off); renders every non-blank `house.ears` line as a sentence; highlights `light.living_room` and `sensor.living_room_lux`. This fixes the first two Hollow automations as `dark-motion-light` then `bright-light-off`.

## Data Models

### Layout (identical in both houses)

`fixtures/samples/hollow-house/layout.json` and `fixtures/samples/quiet-house/layout.json`, byte-identical:

```json
{
  "areas": [
    {
      "id": "living_room",
      "name": "Living room",
      "lights": [{ "entityId": "light.living_room", "contributionLux": 350 }],
      "luxSensors": ["sensor.living_room_lux"],
      "motionSensors": ["binary_sensor.living_room_motion"],
      "doors": []
    },
    {
      "id": "hallway",
      "name": "Hallway",
      "lights": [{ "entityId": "light.hallway", "contributionLux": 300 }],
      "luxSensors": [],
      "motionSensors": ["binary_sensor.hallway_motion"],
      "doors": []
    },
    {
      "id": "bedroom",
      "name": "Bedroom",
      "lights": [{ "entityId": "light.bedroom", "contributionLux": 200 }],
      "luxSensors": [],
      "motionSensors": ["binary_sensor.bedroom_motion"],
      "doors": []
    },
    {
      "id": "kitchen",
      "name": "Kitchen",
      "lights": [{ "entityId": "light.kitchen", "contributionLux": 300 }],
      "luxSensors": [],
      "motionSensors": ["binary_sensor.kitchen_motion"],
      "doors": []
    },
    {
      "id": "front_porch",
      "name": "Front porch",
      "lights": [{ "entityId": "light.porch", "contributionLux": 150 }],
      "luxSensors": [],
      "motionSensors": [],
      "doors": ["binary_sensor.front_door"]
    }
  ]
}
```

Conforms to `Layout`/`Area` in `packages/engine/src/types.ts` and passes the `parseLayout` shape check in `samples.ts`. Area ids match `^[a-z0-9_]+$`; names are title case (Req 4.8). `sensor.living_room_lux` is the only lux sensor (Req 4.6). Every light, motion sensor, lux sensor and door referenced by either `automations.yaml` appears in exactly one area (Req 4.5): the lights `light.living_room`/`light.hallway`/`light.bedroom`/`light.kitchen`/`light.porch`, motion sensors `*_motion`, the lux sensor, and the door `binary_sensor.front_door`. `switch.*`, `input_boolean.*`, `lock.*` and `person.*` are not light/motion/lux/door entities and are not placed in the layout (they enter `Known_Entities` through the IR).

### House spec (identical in both houses)

`fixtures/samples/hollow-house/house.ears` and `fixtures/samples/quiet-house/house.ears`, byte-identical, no comment lines (Req 6), LF endings, final newline. Exactly three sentences:

```
THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute
WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds
WHEN person.alex IS not_home AND person.sam IS not_home THE HOUSE SHALL lock.front_door IS locked WITHIN 2 minutes
```

- Sentence 1 → `Stability` (poltergeist), entity `light.living_room`, maxFlips 10, window 60 000 ms (Req 10.2).
- Sentence 2 → `Invariant` (phantom), guard `binary_sensor.hallway_motion IS on`, forbidden `light.hallway IS off`, tolerance 5000 ms (Req 10.3).
- Sentence 3 → `Response` (unmet_response), trigger `person.alex IS not_home AND person.sam IS not_home`, required `lock.front_door IS locked`, within 120 000 ms (Req 10.4).

Every entity is in `Known_Entities` of its house; every state is a Valid_State of its Fixed_State_Domain (`light`/`binary_sensor` → `on`/`off`, `lock` → `locked`, `person` → `not_home`); every named entity is changeable by an explorer command or an automation (Req 10.6). No sentence names `light.living_room` in an Invariant or Response (Req 10.8). No `group.*` reference (Req 10.7). `parseHouseSpec(text, collectKnownEntities(ir, layout))` returns zero error diagnostics and exactly three monitors (Req 10.9).

### Hollow House `automations.yaml` (13 automations)

First automation `dark-motion-light`, second `bright-light-off` (Req 4, D-4). Every automation has a unique `id` at column 1, an `alias`, and an explicit `mode`. No comment lines (Req 5). Mix of modern (`triggers:`/`trigger:`/`actions:`/`action:`) and legacy (`trigger:`/`platform:`/`action:`/`service:`) syntax.

```yaml
- id: dark-motion-light
  alias: Living room dark and motion light on
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.living_room_motion
      to: "on"
    - trigger: numeric_state
      entity_id: sensor.living_room_lux
      below: 50
  conditions:
    - condition: state
      entity_id: binary_sensor.living_room_motion
      state: "on"
    - condition: numeric_state
      entity_id: sensor.living_room_lux
      below: 50
  actions:
    - action: light.turn_on
      target:
        entity_id: light.living_room
- id: bright-light-off
  alias: Living room too bright light off
  mode: single
  triggers:
    - trigger: numeric_state
      entity_id: sensor.living_room_lux
      above: 300
  actions:
    - action: light.turn_off
      target:
        entity_id: light.living_room
- id: living-room-vacant-off
  alias: Living room vacant light off
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.living_room_motion
      to: "off"
      for: "00:02:00"
  actions:
    - action: light.turn_off
      target:
        entity_id: light.living_room
- id: hallway-motion-light
  alias: Hallway motion light
  mode: single
  trigger:
    - platform: state
      entity_id: binary_sensor.hallway_motion
      to: "on"
  action:
    - service: light.turn_on
      target:
        entity_id: light.hallway
    - delay: "00:01:00"
    - service: light.turn_off
      target:
        entity_id: light.hallway
- id: bedroom-motion-light
  alias: Bedroom motion light
  mode: restart
  trigger:
    - platform: state
      entity_id: binary_sensor.bedroom_motion
      to: "on"
  action:
    - service: light.turn_on
      target:
        entity_id: light.bedroom
- id: bedroom-vacant-off
  alias: Bedroom vacant light off
  mode: single
  trigger:
    - platform: state
      entity_id: binary_sensor.bedroom_motion
      to: "off"
      for: "00:03:00"
  action:
    - service: light.turn_off
      target:
        entity_id: light.bedroom
- id: kitchen-motion-light
  alias: Kitchen motion light
  mode: restart
  trigger:
    - platform: state
      entity_id: binary_sensor.kitchen_motion
      to: "on"
  action:
    - service: light.turn_on
      target:
        entity_id: light.kitchen
- id: kitchen-vacant-off
  alias: Kitchen vacant light off
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.kitchen_motion
      to: "off"
      for: "00:05:00"
  actions:
    - action: light.turn_off
      target:
        entity_id: light.kitchen
- id: front-door-porch-light
  alias: Front door porch light
  mode: restart
  trigger:
    - platform: state
      entity_id: binary_sensor.front_door
      to: "on"
  action:
    - service: light.turn_on
      target:
        entity_id: light.porch
    - delay: "00:02:00"
    - service: light.turn_off
      target:
        entity_id: light.porch
- id: lock-when-everyone-leaves
  alias: Lock front door when everyone leaves
  mode: single
  triggers:
    - trigger: state
      entity_id: person.alex
      to: not_home
    - trigger: state
      entity_id: person.sam
      to: not_home
  conditions:
    - condition: state
      entity_id: person.alex
      state: not_home
    - condition: state
      entity_id: person.sam
      state: not_home
  actions:
    - action: lock.lock
      target:
        entity_id: lock.front_door
- id: away-fan-off
  alias: Turn bedroom fan off when away
  mode: single
  triggers:
    - trigger: state
      entity_id: person.alex
      to: not_home
  conditions:
    - condition: state
      entity_id: person.sam
      state: not_home
  actions:
    - action: switch.turn_off
      target:
        entity_id: switch.bedroom_fan
- id: arrive-home-lamp
  alias: Entryway lamp on arrival
  mode: restart
  triggers:
    - trigger: state
      entity_id: person.alex
      to: home
  actions:
    - action: switch.turn_on
      target:
        entity_id: switch.entryway_lamp
- id: night-mode-sync
  alias: Night mode sync
  mode: single
  triggers:
    - trigger: template
      value_template: "{{ now().hour >= 22 }}"
  actions:
    - action: input_boolean.turn_on
      target:
        entity_id: input_boolean.night_mode
```

### Quiet House `automations.yaml` (14 automations)

Identical to the Hollow House **except** the four living-room/hallway automations, and it adds `hallway-vacant-off`. The nine distractors (`bedroom-motion-light` through `night-mode-sync`) are **byte-for-byte identical** to the Hollow House (Req 7.1). Only the differing automations are shown here; the distractors are exactly as above.

```yaml
- id: dark-motion-light
  alias: Living room dark and motion light on
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.living_room_motion
      to: "on"
  conditions:
    - condition: numeric_state
      entity_id: sensor.living_room_lux
      below: 50
  actions:
    - action: light.turn_on
      target:
        entity_id: light.living_room
- id: bright-light-off
  alias: Living room too bright light off
  mode: single
  triggers:
    - trigger: numeric_state
      entity_id: sensor.living_room_lux
      above: 1000
  actions:
    - action: light.turn_off
      target:
        entity_id: light.living_room
- id: living-room-vacant-off
  alias: Living room vacant light off
  mode: single
  triggers:
    - trigger: state
      entity_id: binary_sensor.living_room_motion
      to: "off"
      for: "00:02:00"
  actions:
    - action: light.turn_off
      target:
        entity_id: light.living_room
- id: hallway-motion-light
  alias: Hallway motion light
  mode: restart
  trigger:
    - platform: state
      entity_id: binary_sensor.hallway_motion
      to: "on"
  action:
    - service: light.turn_on
      target:
        entity_id: light.hallway
- id: hallway-vacant-off
  alias: Hallway vacant light off
  mode: single
  trigger:
    - platform: state
      entity_id: binary_sensor.hallway_motion
      to: "off"
      for: "00:01:00"
  action:
    - service: light.turn_off
      target:
        entity_id: light.hallway
```

Differences from Hollow:
- `dark-motion-light`: **no** `numeric_state` trigger on lux; the single `state` trigger is `binary_sensor.living_room_motion` to `on`, with a `numeric_state` **condition** `lux below 50` (Req 8.2). A fall in lux cannot start it.
- `bright-light-off`: off threshold `above: 1000` = Hysteresis_Threshold (Req 8.1).
- `hallway-motion-light`: mode `restart`, single action `light.turn_on` only, no `delay`, no off action (Req 9.1).
- adds `hallway-vacant-off`: motion `off` `for: "00:01:00"` → `light.turn_off` (Req 9.2).
- `living-room-vacant-off` is identical to Hollow (Req 8.3).

### Automation count and syntax-mix accounting

| Requirement | Hollow | Quiet |
|---|---|---|
| Automation count 12–25 (Req 3.1/3.2) | 13 | 14 |
| ≥3 legacy syntax (Req 3.3) | 5: `hallway-motion-light`, `bedroom-motion-light`, `bedroom-vacant-off`, `kitchen-motion-light`, `front-door-porch-light` | 6: the same five + `hallway-vacant-off` |
| ≥3 modern syntax (Req 3.3) | 8: `dark-motion-light`, `bright-light-off`, `living-room-vacant-off`, `kitchen-vacant-off`, `lock-when-everyone-leaves`, `away-fan-off`, `arrive-home-lamp`, `night-mode-sync` | same 8 |
| ≥2 single, ≥2 restart (Req 3.4) | single: 8; restart: 4 (`bedroom-motion-light`, `kitchen-motion-light`, `front-door-porch-light`, `arrive-home-lamp`) | single: 8; restart: 5 (+`hallway-motion-light`) |
| state trigger with `for` (Req 3.5) | `living-room-vacant-off`, `bedroom-vacant-off`, `kitchen-vacant-off` | +`hallway-vacant-off` |
| numeric_state trigger (Req 3.5) | `bright-light-off` (and `dark-motion-light`) | `bright-light-off` |
| numeric_state condition (Req 3.5) | `dark-motion-light` | `dark-motion-light` |
| fixed `delay` (Req 3.5) | `hallway-motion-light`, `front-door-porch-light` | `front-door-porch-light` |

## Per-house automation tables

### Hollow House: id → purpose → triggers/conditions/actions → writes

| id | mode | purpose | triggers | conditions | actions | writes |
|---|---|---|---|---|---|---|
| `dark-motion-light` | single | lux loop on-rule (Rule A) | state `living_room_motion`→on; numeric `living_room_lux` below 50 | `living_room_motion` is on; `living_room_lux` below 50 | `light.turn_on light.living_room` | `light.living_room` |
| `bright-light-off` | single | lux loop off-rule (Rule B) | numeric `living_room_lux` above 300 | — | `light.turn_off light.living_room` | `light.living_room` |
| `living-room-vacant-off` | single | vacancy off | state `living_room_motion`→off for 2 min | — | `light.turn_off light.living_room` | `light.living_room` |
| `hallway-motion-light` | single | premature-off ghost | state `hallway_motion`→on | — | on `light.hallway`; delay 1 min; off `light.hallway` | `light.hallway` |
| `bedroom-motion-light` | restart | distractor motion on | state `bedroom_motion`→on | — | `light.turn_on light.bedroom` | `light.bedroom` |
| `bedroom-vacant-off` | single | distractor vacancy off | state `bedroom_motion`→off for 3 min | — | `light.turn_off light.bedroom` | `light.bedroom` |
| `kitchen-motion-light` | restart | distractor motion on | state `kitchen_motion`→on | — | `light.turn_on light.kitchen` | `light.kitchen` |
| `kitchen-vacant-off` | single | distractor vacancy off | state `kitchen_motion`→off for 5 min | — | `light.turn_off light.kitchen` | `light.kitchen` |
| `front-door-porch-light` | restart | distractor door-driven | state `front_door`→on | — | on `light.porch`; delay 2 min; off `light.porch` | `light.porch` |
| `lock-when-everyone-leaves` | single | Response satisfier | state `person.alex`→not_home; state `person.sam`→not_home | `person.alex` not_home; `person.sam` not_home | `lock.lock lock.front_door` | `lock.front_door` |
| `away-fan-off` | single | distractor presence→switch | state `person.alex`→not_home | `person.sam` not_home | `switch.turn_off switch.bedroom_fan` | `switch.bedroom_fan` |
| `arrive-home-lamp` | restart | distractor presence→switch | state `person.alex`→home | — | `switch.turn_on switch.entryway_lamp` | `switch.entryway_lamp` |
| `night-mode-sync` | single | **opaque distractor** | `template` (opaque) | — | `input_boolean.turn_on input_boolean.night_mode` | `input_boolean.night_mode` |

### Quiet House: only the rows that differ

| id | mode | purpose | triggers | conditions | actions | writes |
|---|---|---|---|---|---|---|
| `dark-motion-light` | single | correct on-rule (no lux self-trigger) | state `living_room_motion`→on | `living_room_lux` below 50 | `light.turn_on light.living_room` | `light.living_room` |
| `bright-light-off` | single | hysteresis off-rule | numeric `living_room_lux` above 1000 | — | `light.turn_off light.living_room` | `light.living_room` |
| `hallway-motion-light` | restart | vacancy pattern on | state `hallway_motion`→on | — | `light.turn_on light.hallway` | `light.hallway` |
| `hallway-vacant-off` | single | vacancy pattern off | state `hallway_motion`→off for 1 min | — | `light.turn_off light.hallway` | `light.hallway` |

### Entity write/read matrix (shows the distractors are isolated)

"Read by rule" = named by a `house.ears` sentence. "Read by automation" = used in another automation's trigger or condition. Identical for both houses except where noted.

| entity | written by | read by rule | read by another automation's trigger/condition |
|---|---|---|---|
| `light.living_room` | `dark-motion-light`, `bright-light-off`, `living-room-vacant-off` | Stability sentence | none |
| `light.hallway` | Hollow: `hallway-motion-light`. Quiet: `hallway-motion-light`, `hallway-vacant-off` | Invariant sentence | none |
| `lock.front_door` | `lock-when-everyone-leaves` | Response sentence | none |
| `light.bedroom` | `bedroom-motion-light`, `bedroom-vacant-off` | — | none |
| `light.kitchen` | `kitchen-motion-light`, `kitchen-vacant-off` | — | none |
| `light.porch` | `front-door-porch-light` | — | none |
| `switch.bedroom_fan` | `away-fan-off` | — | none |
| `switch.entryway_lamp` | `arrive-home-lamp` | — | none |
| `input_boolean.night_mode` (Isolated_Entity) | `night-mode-sync` only | — | none |
| `binary_sensor.living_room_motion` | commands only (`Motion`) | — | `dark-motion-light`, `living-room-vacant-off` |
| `binary_sensor.hallway_motion` | commands only (`Motion`) | Invariant guard | `hallway-motion-light` (+ `hallway-vacant-off` in Quiet) |
| `binary_sensor.front_door` | commands only (`Door`) | — | `front-door-porch-light` |
| `binary_sensor.bedroom_motion` / `binary_sensor.kitchen_motion` | commands only (`Motion`) | — | the matching motion/vacancy pair |
| `sensor.living_room_lux` | environment model only | — | `dark-motion-light` (Hollow trigger + both-house condition), `bright-light-off` |
| `person.alex` / `person.sam` | commands only (`Presence`) | Response trigger | `lock-when-everyone-leaves`, `away-fan-off`, `arrive-home-lamp` |

The `input_boolean.night_mode` row confirms the Isolated_Entity requirement (Req 2.10, 13.12): it is written by `night-mode-sync` only, read by no rule, and read by no other automation. A `FireOpaque` command therefore cannot change any monitored entity.

### Distractor reachability and the oscillation bound (Req 7.4, 7.5)

Each distractor is reachable by at least one explorer command, and no entity it writes can reach more than 4 Automation_Flips between two consecutive stimulus commands, because every distractor fires only on a state transition created by a stimulus command (`Motion`, `Door`, `Presence`) or by the opaque `FireOpaque`, and none of them re-triggers on its own output.

| distractor | reached by | flips between two stimuli | bound |
|---|---|---|---|
| `bedroom-motion-light` / `bedroom-vacant-off` | `Motion(bedroom, on/off)` + `Advance` | on-flip needs a `Motion(bedroom,on)`; off-flip needs `Motion(bedroom,off)` + 3-min timer | ≤1 per stimulus → ≤4 |
| `kitchen-motion-light` / `kitchen-vacant-off` | `Motion(kitchen, on/off)` + `Advance` | same shape, 5-min off timer | ≤1 per stimulus → ≤4 |
| `front-door-porch-light` | `Door(binary_sensor.front_door, open)` + `Advance` | on then off after a 2-min `delay`; a new open restarts (restart mode) | ≤2 per stimulus → ≤4 |
| `lock-when-everyone-leaves` | `Presence(alex/sam, not_home)` | one `lock.front_door` write per qualifying transition | ≤1 per stimulus |
| `away-fan-off` | `Presence(alex, not_home)` with `sam` not_home | one `switch.bedroom_fan` write | ≤1 per stimulus |
| `arrive-home-lamp` | `Presence(alex, home)` | one `switch.entryway_lamp` write | ≤1 per stimulus |
| `night-mode-sync` | `FireOpaque(night-mode-sync, 0)` | `input_boolean.turn_on` is idempotent; once on it stays on | ≤1 per run |

All of these entities also have no Stability sentence, so the built-in oscillation monitor (more than 4 Automation_Flips in 60 s with no stimulus between) watches them; the per-row bound above shows it reports nothing for any distractor.

## Hollow House ghosts (expectations — reasoning, not verified results)

> The explorer (M4) does not exist yet (D-1); the environment model (M3) is used only by the scripted smoke test (Testing Strategy test 8). Everything in this section is a hand derivation from the semantics in `03` §3.2–§3.3, the environment defaults (contribution 350 lx, report 2 s, deadband 5 lx, ambient dark 5 / dusk 80 / day 600) and the explorer commands and budget in `03` §3.4. These are **expectations labelled "expected, not yet verified"**, not outcomes. P0-13 checks them once M3/M4 exist.

### Lux_Loop_Ghost (poltergeist, Stability sentence)

**Mechanism (reasoning).** `dark-motion-light` turns `light.living_room` on when motion is on and lux is below 50. The environment model raises `sensor.living_room_lux` to `ambient + 350` after the 2 s report interval. At dark ambient that is `5 + 350 = 355`, which crosses `above 300`, so `bright-light-off` fires and turns the light off. Lux falls back toward `5` after the next report; crossing `below 50` fires the `numeric_state` trigger of `dark-motion-light`, whose conditions (motion still on, lux below 50) hold, so the light turns on again. The light flips roughly once per report interval; over 60 s that is far more than 10 Automation_Flips of `light.living_room`, so the Stability sentence `FLIP MORE THAN 10 TIMES IN 1 minute` is violated → poltergeist.

**Threshold reasoning (Req 5.3, 5.4).** The off threshold 300 is below `dark + contribution = 355` (so the light's own contribution crosses it) and above dark ambient 5 (so turning off drops lux back under it). The on threshold 50 is above `dark + deadband = 10` (so the drop to dark ambient is reported and re-crosses it). No YAML path links `light.living_room` to `sensor.living_room_lux`; the loop depends on the environment model alone (Req 5.6, the MWP-5b counterfactual).

**Expected shortest command sequence (EnvCommand terms, ≤6, Req 5.7).** Under D-6 the initial ambient is M3's choice, so the shape is:

1. `SetAmbient(living_room, dark)` — only if the initial ambient is not already dark.
2. `Motion(living_room, on)` — sets `binary_sensor.living_room_motion` on; `dark-motion-light` fires (lux is below 50 at dark), `light.living_room` turns on.
3. `Advance(30 s)` — lets the report interval publish the raised lux, cross 300, fire `bright-light-off`, drop lux, cross 50, and repeat until the flip count exceeds 10.

Expected 2–3 commands (3 if ambient must be set first), inside the 6-command bound. The fixtures encode no initial ambient and no starting lux (Req 5.7, D-6).

**Monitor it violates and why.** The Stability monitor on `light.living_room` counts only Automation_Flips (`spec/monitors/stability.ts`). Both `dark-motion-light` (on) and `bright-light-off` (off) are automation writes with a `cause`, so each flip counts; more than 10 in a 60 s window reports. `involvedAutomationIds` = `["dark-motion-light", "bright-light-off"]`.

### Premature_Off_Ghost (phantom, Invariant sentence)

**Mechanism (reasoning).** `hallway-motion-light` is `single` with `light.turn_on`, a fixed `delay: "00:01:00"`, then `light.turn_off`. On the first `binary_sensor.hallway_motion` → on transition the run starts and schedules the off after 1 min. While the sensor stays on, HA `single` mode ignores every new trigger ("Already running"), so no run cancels the pending off. At the end of the delay `light.hallway` turns off **while motion is still on**, and stays off well beyond the 5 s Invariant tolerance → phantom. This also covers HA scenario S2's `single` sequence (Req 6.4): motion on, off, on-before-delay-ends, motion stays on.

**Expected shortest command sequence (Req 6.5).** `Motion(hallway, on)`, `Advance(2 min)` — 2 commands. The held sensor needs no second motion event. The delay (60 s) is longer than the Invariant tolerance (5 s) and at most 10 min (Req 6.2).

**Expected fix outcome (Req 6.6, labelled, not verified).** Applying the `restart_mode` template (`mode: restart`) is expected to give **"ghost persists"**: a held motion sensor makes no new `on` transition, so there is nothing for `restart` to restart; the pending off still fires. Recorded in `expected.json` with status `expected, not yet verified`. A "turn off when motion clears" template is planned for M7 and is only noted (Req 12.8).

**Monitor it violates and why.** The Invariant monitor (`spec/monitors/invariant.ts`) counts a forbidden interval only when the Entry_Step into `light.hallway = off` has a `cause` (D-5). The off is written by the automation's `light.turn_off` action, which carries a `cause`, so the interval is a Counted_Bad_Interval and reports once it exceeds the 5 s tolerance while the guard `binary_sensor.hallway_motion IS on` holds. `involvedAutomationIds` = `["hallway-motion-light"]`.

## Quiet House: why no ghost is expected (reasoning to be checked when M4 exists)

> All arguments below are hand derivations under the Default_Budget (300 runs, ≤20 commands, 8 s) and Env_Defaults (Advance steps; `FireOpaque`; `ManualToggle`; `SetAmbient` dark 5 / dusk 80 / day 600; contribution 350; report 2 s; deadband 5). They are expectations, not results.

### Hysteresis derivation (Req 8.1, 8.4)

Hysteresis_Threshold = `ambient_max_expected + own_light_contribution + margin` = `600 (day) + 350 (light.living_room) + 50 (chosen margin) = 1000 lx`. The 50 lx margin is a **chosen number, not a measurement**. With the light on at day ambient, room lux is `600 + 350 = 950`, which is **below 1000** (`950 < 1000`), so the `numeric_state above 1000` trigger of `bright-light-off` never crosses while ambient is at most 600 lx. `bright-light-off` therefore cannot fire under Env_Defaults, so it never turns `light.living_room` off and cannot start a lux loop.

This derivation holds only because `living_room` has **exactly one** light, `light.living_room` at 350 lx (Req 8.7). The general condition is `threshold > 600 + Σ contributionLux of living_room lights` (Req 8.8); a second living-room light would push the sum past 400 and need a higher threshold. Fixture test 7 asserts both facts (Req 13.15).

### Stability (FLIP MORE THAN 10 TIMES IN 1 minute on `light.living_room`) — bound argument (Req 10.10)

Writers of `light.living_room` in the Quiet House: `dark-motion-light` (on), `bright-light-off` (off), `living-room-vacant-off` (off).

- `bright-light-off` never fires (hysteresis argument above), so it contributes no flip.
- `dark-motion-light` in the Quiet House has **no `numeric_state` trigger** (Req 8.2); it fires only on a `binary_sensor.living_room_motion` → on transition, i.e. a `Motion(living_room, on)` stimulus command. `single` mode plus the "light must have been off" reality means each `Motion(living_room, on)` yields at most one on-flip. A fall in lux (from the light turning off, or from `SetAmbient`) cannot start it, so there is no self-sustaining loop.
- `living-room-vacant-off` turns the light off only after `binary_sensor.living_room_motion` has been off for 2 minutes, so each off-flip costs a `Motion(living_room, off)` plus a 2-minute advance. Within any 60 s window at most one such off can complete.
- `ManualToggle(light.living_room)` writes without a `cause`, so it is **not** an Automation_Flip and is not counted by the Stability monitor (`spec/timeline.ts isAutomationFlip`). Repeated `ManualToggle` cannot raise the count.
- `FireOpaque` only writes `input_boolean.night_mode`; `SetAmbient` only changes lux, which the Quiet `dark-motion-light` does not watch. Neither flips `light.living_room`.

Each counted flip of `light.living_room` therefore requires a distinct motion stimulus command (on-flips) or a 2-minute-gated vacancy timer (off-flips). To exceed 10 automation flips in 60 s you would need more than 10 such events in one minute; the 2-minute vacancy gate and the single-shot on-rule make this impossible within the ≤20-command budget and the 60 s window. Expected: `light.living_room` stays at or below 10 flips per minute → no poltergeist. The built-in oscillation monitor additionally **skips** `light.living_room` because it carries a Stability sentence (Req 16.7, `spec/monitors/oscillation.ts`).

### Invariant (WHILE `hallway_motion` on … NOT `light.hallway` off FOR LONGER THAN 5 s) — argument (Req 9.4, 9.5, D-5)

In the Quiet House `light.hallway` is written only by `hallway-motion-light` (on, restart) and `hallway-vacant-off` (off). `hallway-vacant-off` turns the light off only after `binary_sensor.hallway_motion` has been off for 1 minute, so at the moment of the off the guard `binary_sensor.hallway_motion IS on` is false — no forbidden interval opens from an automation write. `hallway-motion-light` has no off action, so no automation turns `light.hallway` off while motion is on. The only ways `light.hallway` could be off while motion is on are a `ManualToggle` or an initial `off` state, and under the updated Invariant rule (D-5) neither counts: a Counted_Bad_Interval needs an Entry_Step with a `cause`. Expected: 0 Invariant violations. This **relies on D-5** and is recorded in `expected.json` `quiet-house.assumptions`.

### Response (WHEN both persons not_home … `lock.front_door` locked WITHIN 2 min) — argument

`lock-when-everyone-leaves` locks `lock.front_door` when `person.alex` or `person.sam` transitions to `not_home` while the other is already `not_home`. The Response window opens on the false→true transition of "both not_home"; the same transition is the automation's trigger, and the condition "both not_home" holds, so `lock.lock` runs in the same virtual instant — far inside the 2-minute window. Persons start `not_home` (R-26), which is an initial truth that opens no window (`spec/monitors/response.ts`). **Start states (D-7).** With the R-26 defaults (`person.*` = `not_home`, `lock.front_door` = `unlocked`) the trigger "both not_home" is already true at t=0 while the lock is unlocked. The M5 Response monitor opens no window for a trigger already true at the Initial_States (house-spec-and-monitors Req 15.2), so no Response window opens at t=0 and no unmet_response ghost arises from the start states. A window opens only after a later false→true transition (for example `Presence(alex, home)` then `Presence(alex, not_home)`), and that same transition fires `lock-when-everyone-leaves`. No `initial-states.json` is needed, consistent with D-6 (M3 decides start states). Expected: the Response is always met → no unmet_response. The same automation is present and identical in the Hollow House, so its Response is met there too (the Hollow House lists only the two ghosts above).

### Built-in oscillation monitor — argument

`light.living_room` is skipped (Stability sentence). Every other written entity is covered by the per-distractor bound table above (≤4 Automation_Flips between two consecutive stimulus commands), and `light.hallway` in the Quiet House flips at most once per motion stimulus or 1-minute vacancy timer. Expected: the oscillation monitor reports nothing in the Quiet House.

## Expected ghosts file (`fixtures/samples/expected.json`)

Valid JSON, `schemaVersion` 1, top-level `status` = `expected, not yet verified`, `houses` with keys `hollow-house` and `quiet-house` (Req 12.1). No occurrence of the word "safe" (Req 12.6). No timing/run-count/seed stated as a result; the seed and budget appear only as the **planned check** inside `quiet-house.assumptions` (Req 12.5).

```json
{
  "schemaVersion": 1,
  "status": "expected, not yet verified",
  "houses": {
    "hollow-house": {
      "expectedGhosts": [
        {
          "id": "hollow-lux-loop",
          "ghostClass": "poltergeist",
          "monitorSentence": "THE HOUSE SHALL NOT light.living_room FLIP MORE THAN 10 TIMES IN 1 minute",
          "involvedAutomationIds": ["dark-motion-light", "bright-light-off"],
          "mechanism": "dark-motion-light turns light.living_room on when motion is on and lux is below 50; the environment model raises sensor.living_room_lux to ambient plus the light contribution after the report interval, crossing above 300; bright-light-off turns the light off; lux falls back below 50 and the numeric_state trigger of dark-motion-light fires again. The light flips about once per report interval, which exceeds 10 flips in 1 minute.",
          "sources": [
            "https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267"
          ],
          "status": "expected, not yet verified"
        },
        {
          "id": "hollow-hallway-premature-off",
          "ghostClass": "phantom",
          "monitorSentence": "WHILE binary_sensor.hallway_motion IS on THE HOUSE SHALL NOT light.hallway IS off FOR LONGER THAN 5 seconds",
          "involvedAutomationIds": ["hallway-motion-light"],
          "mechanism": "hallway-motion-light runs in single mode: on a motion on transition it turns light.hallway on, waits a fixed 1 minute delay, then turns it off. While binary_sensor.hallway_motion stays on, new motion is ignored (single mode), so the pending off still runs and the light turns off with motion still on, staying off longer than the 5 second tolerance.",
          "sources": [
            "https://community.home-assistant.io/t/automation-modes-solved/308361",
            "https://community.home-assistant.io/t/trying-to-create-an-automation-with-three-motion-sensors/697980/55"
          ],
          "status": "expected, not yet verified",
          "expectedFixOutcomes": [
            {
              "template": "restart_mode",
              "expectedReverification": "ghost persists",
              "status": "expected, not yet verified"
            }
          ],
          "notes": "A \"turn off when motion clears\" fix template is planned for M7 and does not exist yet; no expected outcome is listed for that planned template."
        }
      ]
    },
    "quiet-house": {
      "expectedGhosts": [],
      "assumptions": [
        "Planned check: seed 42 with the default budget (300 runs, at most 20 commands per run, 8 second timeout). This is the planned check, not an outcome.",
        "The Invariant sentence relies on the updated rule (D-5): a Counted_Bad_Interval needs an Entry_Step with a cause, so a light.hallway off state entered by ManualToggle or present as an initial state is not a violation.",
        "bright-light-off cannot fire while ambient is at most 600 lx: day ambient 600 plus the light.living_room contribution 350 is 950, below the 1000 lx off threshold. The 50 lx margin is a chosen number, not a measurement.",
        "dark-motion-light has no numeric_state trigger on lux, so a fall in lux cannot start it and no lux loop forms.",
        "These are hand-derived expectations under D-1 (explorer M4 not built yet); whether they hold is checked later by P0-13."
      ]
    }
  }
}
```

Schema notes mapped to Req 12: two ghosts for `hollow-house` with the exact classes, sentences, and `involvedAutomationIds` (Req 12.3); zero ghosts and an `assumptions` array for `quiet-house` including the D-5 dependency (Req 12.4); the phantom carries `expectedFixOutcomes` with `restart_mode` → `ghost persists` and a `notes` string for the M7 template (Req 12.7, 12.8). Every `monitorSentence` is a character-for-character line of the house spec; every `involvedAutomationIds` entry is an id in that house's `automations.yaml`; every `sources` URL also appears in `SOURCES.md`.

## Provenance file (`fixtures/samples/SOURCES.md`) — structure

`SOURCES.md` is authored in the task, not here: Req 11.3 forbids listing a thread as provenance until it has been opened and read during this feature's tasks. This design fixes its **structure**. The task fills the "verified in task" column by re-opening each thread; the three threads below are the candidates the requirements' pre-check matched, marked **"to be re-opened and confirmed in the task"** — they are **not** confirmed provenance yet.

```markdown
# Ghost provenance — Sample Houses

All threads were opened and read during the sample-houses tasks. Dates are the post date and the date the page was opened. Content is paraphrased; at most 30 consecutive words are quoted from any one thread.

## Lux_Loop_Ghost (poltergeist)

| URL | Title on page | Post date | Opened and checked | Verdict | Paraphrase |
|---|---|---|---|---|---|
| https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267 | <to be re-opened and confirmed in the task> | <fill in task> | <fill in task> | matches | <one sentence, paraphrased> |

## Premature_Off_Ghost (phantom)

| URL | Title on page | Post date | Opened and checked | Verdict | Paraphrase |
|---|---|---|---|---|---|
| https://community.home-assistant.io/t/automation-modes-solved/308361 | <to be re-opened and confirmed in the task> | <fill in task> | <fill in task> | matches | <one sentence, paraphrased> |
| https://community.home-assistant.io/t/trying-to-create-an-automation-with-three-motion-sensors/697980/55 | <to be re-opened and confirmed in the task> | <fill in task> | <fill in task> | matches | <one sentence, paraphrased> |

## Candidate threads from docs/planning/SOURCES.md §4 that were opened (Req 11.5)

| URL | Verdict |
|---|---|
| https://community.home-assistant.io/t/i-turn-on-the-lights-when-the-luminance-lux-is-low-but-then/635267 | matches |
| https://community.home-assistant.io/t/motion-sensor-and-too-high-lux-after-light-got-on-and-off/125452 | related, different mechanism |
| https://community.home-assistant.io/t/how-to-stop-a-motion-feedback-loop-triggering-a-light-when-its-turned-off/437217 | related, different mechanism |
| https://community.home-assistant.io/t/help-solution-for-unstable-morning-light-sensor-automation-trigger/757182 | related, different mechanism |

The margin of 50 lx in the Quiet House hysteresis threshold is a chosen number, not a measurement; under Env_Defaults the Quiet House bright-light-off cannot fire while ambient is at most 600 lx (Req 8.4).
```

Rules enforced by the task and checked by a fixture test: each listed thread records URL, title as shown, post date, date opened, and a one-sentence paraphrase (Req 11.2); only threads actually opened are listed (Req 11.3); if no matching thread is found for a ghost, the file states "No verified thread found" and that ghost's `sources` in `expected.json` is empty (Req 11.4); at most 30 consecutive words quoted from any thread (Req 11.6). The word "safe" never appears.

## Assumptions file (`fixtures/samples/README.md`) — content (Req 14)

`README.md` sits directly in `fixtures/samples/` (Req 1.8). `apps/web/src/samples.ts` discovers only folders that hold all three house files, so a top-level `README.md` is not listed as a sample (D-4). The file lists every chosen number as an assumption and states no verified result. It never uses the word "safe" and states no timing, run count or seed result as an outcome (Req 14.7). Required content:

```markdown
# Sample houses — assumptions

Every number below is a chosen value or is derived from the environment defaults of 03 §3.3 (ambient dark 5 lx, dusk 80 lx, day 600 lx, report interval 2 s, deadband 5 lx). None is a measurement. The expected ghosts in expected.json are hand-derived expectations with status "expected, not yet verified"; the explorer (M4) and environment model (M3) do not exist yet, and P0-13 checks them later.

## Light contributions (layout.json, both houses)

| Light | Area | contributionLux | Used by an expectation? |
|---|---|---|---|
| light.living_room | living_room | 350 | yes (lux loop, Quiet threshold) |
| light.hallway | hallway | 300 | no |
| light.bedroom | bedroom | 200 | no |
| light.kitchen | kitchen | 300 | no |
| light.porch | front_porch | 150 | no |

## Lux thresholds

- Hollow House bright-light-off: above 300 lx (chosen). Reason: 5 lx dark ambient < 300 < 5 + 350 = 355 lx, so the light's own contribution crosses it.
- Hollow House dark-motion-light: below 50 lx (chosen). Reason: 50 > 5 lx dark ambient + 5 lx deadband.
- Quiet House bright-light-off: above 1000 lx = 600 lx day ambient + 350 lx own light + 50 lx margin. The 50 lx margin is a chosen number, not a measurement.
- The 1000 lx threshold is valid only while living_room has exactly one light with contributionLux 350 (600 + 350 = 950 < 1000). Adding a living-room light needs a threshold above 600 + the sum of all living-room contributions. A fixture test checks this.

## Durations

- Hollow House hallway-motion-light delay: 1 minute (chosen).
- Quiet House hallway-vacant-off clear time (for): 1 minute (chosen).

## House spec values (house.ears, both houses)

- Stability: more than 10 flips in 1 minute (chosen).
- Invariant: 5 seconds tolerance (chosen).
- Response: 2 minutes deadline (chosen).

## Rules the expectations depend on

- Invariant: only a Counted_Bad_Interval counts, that is, the forbidden state must be entered by an automation write (house-spec-and-monitors, D-5). The Quiet House expectation of 0 Invariant ghosts depends on this rule.
- Response: no window opens for a trigger already true at the start states (house-spec-and-monitors Req 15.2). With the default start states (person.* not_home, lock unlocked) no Response window opens at t=0 (D-7).
```

The task may reword the prose, but every number and dependency above must appear.

## Error Handling

These are static fixtures, so "errors" are authoring mistakes caught by the fixture tests, not runtime failures:

- A YAML or schema error in an `automations.yaml` surfaces as an `error`-severity `Diagnostic` from `parseAutomations`; the parse fixture test fails and names the file (Req 2.2, 13.3).
- An unknown entity or invalid state in a `house.ears` surfaces as an `error`-severity `Diagnostic` from `parseHouseSpec`; the spec fixture test fails (Req 10.9, 13.4).
- A malformed `expected.json`, a drifted `monitorSentence`, an unknown `involvedAutomationIds` id, or a `sources` URL missing from `SOURCES.md` fails the expected-ghosts test (Req 13.6, 13.13).
- Any `group.` reference in a house's `automations.yaml` or `house.ears` fails the group-scan test, naming the file and line (Req 13.14).
- A second `living_room` light, a changed `light.living_room` contribution, or a Quiet `bright-light-off` threshold at or below `600 + Σ living_room contributionLux` fails the living-room threshold test (Req 13.15).
- A second unsupported construct (coverage `unsupported.length !== 1`) or a diagnostic not belonging to the opaque `template` trigger fails the parse fixture test (Req 2.3, 2.4, 13.11).

## Testing Strategy

Example-based fixture tests only (no property-based tests — see Overview). No test runs the explorer or asserts that the explorer finds or does not find a ghost (Req 13.9). Test 8 is the one scripted simulator run (Req 15): fixed commands, fixed seed, Hauntproof output only. All test files import only from the public `@hauntproof/engine` entry point (or the engine `src/index.ts`) and resolve fixture paths from the test file's own location (Req 13.10). `vitest.config.ts` already includes `test/**/*.test.ts`, so the new `test/fixtures/` directory is picked up with no config change.

### 1. `packages/engine/test/parse/hollowHouse.test.ts` (enable the two skipped checks, Req 13.1)

Change both `it.skip` to `it` and load the real Hollow House `automations.yaml` from disk (not an inline string). Asserts:
- parses to between 12 and 25 automations inclusive (Req 3.1, 13.2);
- zero `error`-severity diagnostics (Req 3.2).

### 2. `packages/engine/test/fixtures/sampleHouses.parse.test.ts` (new)

For each house (`hollow-house`, `quiet-house`), load `automations.yaml` and `parseAutomations`:
- 12–25 automations (Req 13.2);
- zero `error` diagnostics (Req 13.3);
- `coverage.unsupported.length === 1` and its `automationId === "night-mode-sync"` (Req 13.3);
- `coverage.supported < coverage.total` (Req 13.3);
- every `warning`/`info` diagnostic (if any) has a range inside the `night-mode-sync` block / corresponds to its `template` trigger (Req 13.11);
- Hollow: first automation id is `dark-motion-light`, second is `bright-light-off` (Req 13.8).

### 3. `packages/engine/test/fixtures/sampleHouses.spec.test.ts` (new)

For each house: `parseHouseSpec(houseEars, collectKnownEntities(ir, layout))`:
- zero `error` diagnostics;
- one `Monitor` per non-blank line (three monitors) (Req 13.4);
- the two houses' `house.ears` strings are identical (Req 13.7).

### 4. `packages/engine/test/fixtures/sampleHouses.layout.test.ts` (new)

- Each `layout.json` conforms to the Layout_Shape (a local shape check mirroring `parseLayout` in `samples.ts`: `areas` array; each area has string `id`/`name`, `lights[]` with string `entityId` and numeric `contributionLux`, and string arrays `luxSensors`/`motionSensors`/`doors`) (Req 13.5).
- Every light, motion sensor, lux sensor and door referenced by the matching `automations.yaml` appears in exactly one area (Req 13.5). Light/motion/lux/door references are collected from the parsed IR plus the layout; the test cross-checks presence.
- The two houses' layouts are equal as parsed JSON (Req 13.7).

### 5. `packages/engine/test/fixtures/expectedGhosts.test.ts` (new)

Load `expected.json`, both `house.ears`, both `automations.yaml`, and `SOURCES.md` as text:
- schema of Req 12 (schemaVersion 1; top-level `status`; `houses.hollow-house`/`houses.quiet-house`; each ghost has `id`, `ghostClass` ∈ the four classes, `monitorSentence`, `involvedAutomationIds`, `mechanism`, `sources`, `status`) (Req 13.6);
- every `status` equals `expected, not yet verified` (Req 13.6);
- every `monitorSentence` is a non-blank line of the matching house spec (Req 13.6);
- every `involvedAutomationIds` entry is an automation id in the matching `automations.yaml` (Req 13.6);
- every `sources` URL appears in `SOURCES.md` (Req 13.6);
- `quiet-house.expectedGhosts` is empty (Req 13.6);
- the phantom entry has `expectedFixOutcomes` (`restart_mode` → `ghost persists`, status = Expected_Status) and the `notes` string, and `quiet-house.assumptions` includes the D-5 dependency (Req 13.13).

### 6. `packages/engine/test/fixtures/isolation.test.ts` (new)

- Isolated_Entity (`input_boolean.night_mode`): not named in the `house.ears`; not referenced by any other automation's trigger or condition; written by no automation other than `night-mode-sync` (Req 13.12).
- Group scan: scan both `automations.yaml` and both `house.ears` for `group.` references; fail naming file and line if any is found (Req 13.14).

### 7. `packages/engine/test/fixtures/livingRoomThreshold.test.ts` (new)

- In each house's `layout.json`, the `living_room` area has exactly one light, with `entityId` `light.living_room` and `contributionLux` 350 (Req 8.7, 13.15).
- In the Quiet House IR, the `bright-light-off` automation has a `numeric_state` trigger on `sensor.living_room_lux` whose `above` is greater than `600 + Σ contributionLux` of the Quiet `living_room` lights (Req 8.8, 13.15). The 600 is the day ambient of Env_Defaults, written in the test as a named constant with a comment that it comes from `03` §3.3.

### 8. `packages/engine/test/fixtures/smoke.sim.test.ts` (new, scripted simulator smoke test, Req 15)

**What it is.** A scripted simulation with fixed commands and seed 42, following the pattern of `packages/engine/test/env/counterfactual.test.ts`. It is not an explorer search, it does not read or change `expected.json`, and its results are Hauntproof output, not a claim about Home Assistant (Req 15.1, 15.13, 15.14). It imports only from the engine's public entry point: `parseAutomations`, `collectKnownEntities`, `parseHouseSpec`, `createEnvironmentModel`, `DEFAULT_ASSUMPTIONS`, `simulate`, `runMonitors` and types (Req 15.2). Internal helpers such as `spec/timeline.ts isAutomationFlip` are not public, so the test counts flips itself (below).

**Setup per house.** Load the house with the shared loader (task 2.1). `monitors = parseHouseSpec(houseEars, collectKnownEntities(ir, layout)).monitors`. `created = createEnvironmentModel(layout, { ...DEFAULT_ASSUMPTIONS, environmentEnabled: true })`; if `!created.ok`, fail with `JSON.stringify(created.error)` (Req 15.3). Run `simulate(ir, commands, { seed: 42, layout, initialStates: { ...SMOKE_INITIAL_STATES }, environment: created.model })`.

**Initial states (Req 15.4).** The fixtures encode no initial states (D-6), so the test supplies them as one constant `SMOKE_INITIAL_STATES`:

| Entity | State | Why |
|---|---|---|
| `light.living_room`, `light.hallway` | `off` | Lights start off (R-26 default, written explicitly) |
| `binary_sensor.living_room_motion`, `binary_sensor.hallway_motion` | `off` | No motion before the first command |
| `person.alex`, `person.sam` | `home` | People home; the Response trigger "both not_home" is false and no command makes it true, so the Response monitor stays silent and does not mask the result |
| `lock.front_door` | `unlocked` | R-26 default, written explicitly |
| `sensor.living_room_lux` | `5` | Dark ambient (5 lx), the value the M3 counterfactual helper (`COUNTERFACTUAL_INITIAL_STATES`) uses with a dark start |

Every other entity takes the simulator default (D-3). The same object is passed to `runMonitors`.

**Flip counting.** An Automation_Flip of entity `E` is a trace step with a `cause`, an `effect` on `E`, and `effect.old !== effect.new`. The test logs, for every run, each flip as `time:newState` for `light.living_room` and `light.hallway`, and every violation's sentence and `stepIndex` (Req 15.12).

**Sequences.**

- Lux_Sequence: `[{ kind: "SetAmbient", area: "living_room", level: "dark" }, { kind: "Motion", area: "living_room", on: true }, { kind: "Advance", deltaMs: 60_000 }]`.
- Hallway_Sequence: `[{ kind: "Motion", area: "hallway", on: true }, { kind: "Advance", deltaMs: 3_000 }, { kind: "Motion", area: "hallway", on: false }, { kind: "Advance", deltaMs: 4_000 }, { kind: "Motion", area: "hallway", on: true }, { kind: "Advance", deltaMs: 120_000 }]`.

`runMonitors(monitors, result.trace, { ...SMOKE_INITIAL_STATES }, undefined, finalTime)`, where `finalTime` is the simulated time at the end of the commands (60 000 ms for the Lux_Sequence, 127 000 ms for the Hallway_Sequence; read from the last trace step or `result.last`, whichever the result exposes). The default options keep the built-in oscillation monitor enabled.

**Expected outcomes and reasoning (hand-derived, Env_Defaults: contribution 350 lx, report interval 2 s, deadband 5 lx, dark 5 lx).**

| # | House, sequence | Expected | Reasoning |
|---|---|---|---|
| a | Hollow, Lux_Sequence | More than 4 Automation_Flips of `light.living_room`; at least one violation whose sentence names `light.living_room` (Req 15.5, 15.6) | `Motion(living_room, on)` fires `dark-motion-light` (lux 5 < 50, motion on): light on. After the 2 s report, lux = 5 + 350 = 355 > 300: `bright-light-off` turns it off. The next report gives 5 < 50: the `numeric_state` trigger of `dark-motion-light` fires again with motion still on: light on, and so on. Roughly one flip per report interval, far more than 4 in 60 s. The built-in oscillation monitor skips `light.living_room` because it has a Stability sentence, so the violation expected is the Stability sentence (more than 10 flips in 1 minute) |
| b | Hollow, Hallway_Sequence | A step with a `cause` sets `light.hallway` to `off` while `binary_sensor.hallway_motion` is `on`; `runMonitors` reports the Invariant (WHILE) sentence (Req 15.8, 15.9) | t = 0: motion on starts `hallway-motion-light` (`single`): light on, 1 min delay. t = 3 s motion off; t = 7 s motion on: the automation is still running, so `single` ignores the trigger. At about t = 60 s the pending `light.turn_off` runs while motion has been on since 7 s. The light stays off until t = 127 s, 67 s, well over the 5 s tolerance, and the entry step has a `cause` (Counted_Bad_Interval, D-5) |
| c1 | Quiet, Lux_Sequence | At most 1 Automation_Flip of `light.living_room`; no violation (Req 15.10, 15.11) | `Motion(living_room, on)` fires the Quiet `dark-motion-light` (lux 5 < 50): light on, 1 flip. Lux = 355 < 1000, so `bright-light-off` does not fire. Motion stays on, so `living-room-vacant-off` (motion off for 2 min) does not fire. The Quiet `dark-motion-light` has no lux trigger, so nothing re-fires |
| c2 | Quiet, Hallway_Sequence | No violation (Req 15.11) | Motion on at t = 0: `hallway-motion-light` (`restart`, on only) turns the light on. Motion off at 3 s starts the 1 min `for` of `hallway-vacant-off`; motion on at 7 s cancels it after 4 s. Motion then stays on, so no automation turns the light off before t = 127 s |

In the Hallway_Sequence no living-room motion occurs, so `dark-motion-light` (both houses) cannot turn `light.living_room` on, whatever lux the environment model reports. No distractor reads `binary_sensor.living_room_motion`, `binary_sensor.hallway_motion` or `sensor.living_room_lux` (Req 7.8, entity matrix), and the people stay home, so no other monitor has input.

**What it asserts and what it does not.** It asserts exactly the rows above. In row a it asserts "more than 4 flips" and "some violation names `light.living_room`"; it does not assert which monitor reports it or a flip count above 4 (Req 15.6). If the run shows more than 4 flips but no violation naming `light.living_room` (neither Stability nor oscillation), the test fails and the observed counts are reported as a finding (Req 15.7). It does not touch `expected.json` (Req 15.14).

### Testing-strategy note on PBT applicability

The engine already property-tests `parseAutomations` (legacy/modern equivalence, determinism, never-throws), `parseHouseSpec` (totality, determinism, round-trip) and the monitors. Those properties cover the general input space. This feature's artifacts are specific files, so example-based assertions are the correct tool; adding property-based tests here would duplicate existing engine coverage without testing the fixtures.

## Requirements Traceability

| Req | Covered by |
|---|---|
| 1.1–1.3 | Three files per house; `expected.json`/`SOURCES.md` at `fixtures/samples/`; Hollow placeholder replaced |
| 1.8 | `README.md` at `fixtures/samples/` (Assumptions file section) |
| 1.4, 1.5, 1.6 | First two Hollow automations fixed; no comment lines; test 1/2/6 |
| 1.7 | UTF-8/LF/final newline (authored; data model notes) |
| 2.1–2.11 | `night-mode-sync` opaque template + Isolated_Entity; parse tests 2 and 6 |
| 2.12 | `person.*` only; group-scan test 6 |
| 3.1–3.6 | Count/syntax-mix accounting table; tests 1, 2 |
| 4.1–4.8 | Layout data model; test 4 |
| 5.1–5.7 | `dark-motion-light`/`bright-light-off` bodies; Lux_Loop_Ghost reasoning |
| 6.1–6.6 | `hallway-motion-light` body; Premature_Off_Ghost reasoning; `expected.json` fix outcome |
| 7.1–7.8 | Distractor set, matrix, reachability/oscillation table; lock exception noted |
| 8.1–8.6 | Quiet living-room bodies; hysteresis derivation; trade-off note (Req 8.6) |
| 8.7, 8.8 | One-light note in the hysteresis derivation; D-G; test 7 |
| 9.1–9.5 | Quiet `hallway-motion-light`/`hallway-vacant-off`; Invariant argument; D-5 note |
| 10.1–10.10 | House spec data model; monitor mapping; Stability bound argument |
| 11.1–11.6 | `SOURCES.md` structure; verdict table; quote/paraphrase rules |
| 12.1–12.8 | `expected.json` content and schema notes |
| 13.1–13.14 | Testing Strategy tests 1–6 (13.9 also test 8 scope note) |
| 13.15 | Testing Strategy test 7 |
| 14.1–14.7 | Assumptions file (`README.md`) content |
| 15.1–15.4, 15.12–15.14 | Testing Strategy test 8: setup, `SMOKE_INITIAL_STATES` table, flip logging, scope limits |
| 15.5–15.7 | Test 8 row a (Hollow lux loop) |
| 15.8, 15.9 | Test 8 row b (Hollow hallway premature off) |
| 15.10, 15.11 | Test 8 rows c1 and c2 (Quiet House) |
| D-7 | Response argument (start states); D-D |

Trade-off recorded for Req 8.6: when `binary_sensor.living_room_motion` is already on as ambient falls from dusk to dark, the Quiet `dark-motion-light` (no lux trigger) turns `light.living_room` on only at the **next** motion on transition. This is the accepted cost of removing the lux self-trigger.

## Open Items for the teammate

1. **Glossary vs Req 7.6 tension (non-blocking).** The glossary defines a Distractor as writing no entity a spec sentence names, but Req 7.6 names `lock-when-everyone-leaves` a Distractor that writes `lock.front_door` (named by the Response sentence), and Req 7.3 carves out that exact exception. This design treats `lock-when-everyone-leaves` as the shared Response-satisfier that is allowed to write `lock.front_door`. No fixture test asserts the general "distractors write no spec entity" rule, so there is no test conflict. Confirm this reading before authoring.
2. **`SOURCES.md` thread verification (Req 11.3, 11.5).** The three threads (635267; 308361; 697980 post 55) are marked "to be re-opened and confirmed in the task". The task must open and read each, fill the title/post-date/opened-date/paraphrase, and set each verdict. If a thread no longer matches, set "No verified thread found" for that ghost and empty its `sources` in `expected.json` (Req 11.4).
3. **Layout `contributionLux` for non-loop rooms.** `hallway`/`bedroom`/`kitchen`/`front_porch` lights carry chosen contributions (300/200/300/150). Only `living_room` at 350 is load-bearing (Req 4.3); the others satisfy `parseLayout` and are not referenced by any expectation. Adjust freely if a different number reads better on the floorplan, and update `README.md` to match (Req 14.1).
4. **D-5 dependency (hard).** The Quiet House's 0-Invariant expectation relies on the updated Invariant rule owned by `house-spec-and-monitors` and the matching `limitations.md` line. Both are already present in the read sources; if that change is reverted, the Quiet House expectation (and `expected.json` `quiet-house.assumptions`) must be revisited.
