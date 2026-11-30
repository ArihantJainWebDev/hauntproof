# 05: UI/UX Design Specification

## 1. Design principles

1. **An investigation instrument, not a Halloween card.** The reference point is a forensic lab at night: calm, precise, dark. The horror comes from **what the evidence reveals**, not from decoration.
2. **Every pixel explains causality.** If an element does not help answer *what fired, what changed in the room, what reacted, and which rule broke*, remove it.
3. **The spooky layer is functional and optional:**
   - **Daylight** is a clean report mode for daily use and for screenshots.
   - **Séance** dims the house and lets the trace "haunt" the floorplan during replay.
4. **Honesty is visible.** Coverage, explored bounds and assumptions are always one click away, and are never hidden behind marketing copy.
5. **Mischief with clarity.** This follows a Kiro UX judge's guidance: a little wit in microcopy and error states, without compromising what to do next.

**Anti-patterns banned:**
- Gradient blobs or glassmorphism
- Neon everywhere
- Fake progress bars
- Charts without a decision attached
- Skull icons
- Dripping-blood fonts
- Autoplaying sound

## 2. Design system

### 2.1 Color tokens

The default theme is dark. Daylight is a full light theme. Contrast was checked against WCAG AA for text.

| Token | Séance (dark) | Daylight (light) | Use |
|---|---|---|---|
| `--bg` | `#0B0D10` | `#F7F7F5` | App background |
| `--surface` | `#12151A` | `#FFFFFF` | Panels |
| `--surface-2` | `#181C22` | `#F0F0EC` | Raised / hover |
| `--border` | `#262B33` | `#DEDED8` | Hairlines |
| `--text` | `#E6E8EB` | `#17191C` | Primary text |
| `--text-2` | `#9AA3AE` | `#4F5661` | Secondary |
| `--text-3` | `#6B7480` | `#7A808A` | Metadata (large or bold only on dark) |
| `--accent` | `#5EEAD4` (ectoplasm) | `#0F766E` | Focus, active step, primary action |
| `--ghost` | `#F87171` | `#B91C1C` | Violations, ghosts |
| `--warn` | `#FBBF24` | `#B45309` | Over-approximations, assumptions |
| `--ok` | `#4ADE80` | `#15803D` | Re-verified, no violation in bound |
| `--env-lux` | `#FDE68A` | `#A16207` | Illuminance channel |
| `--env-temp` | `#FB923C` | `#C2410C` | Temperature channel (P1) |
| `--auto` | `#A78BFA` | `#6D28D9` | Automations |
| `--time` | `#60A5FA` | `#1D4ED8` | Timers, delays, `for:` |

**Rule:** colour is never the only signal. Every coloured item also carries an icon and a text label.

### 2.2 Typography

| Role | Font | Size / line height | Notes |
|---|---|---|---|
| Display (landing title, ghost names) | **Instrument Serif** (self-hosted Fontsource package) | 40/44, 28/32 | Restrained gothic touch. Use for at most 3 elements per screen. |
| UI text | **Inter** | 14/20 body, 13/18 dense, 12/16 meta | Tabular numerals for times |
| Code / entity IDs / YAML | **JetBrains Mono** | 13/20 | Entity IDs are always in mono |

### 2.3 Spacing, radius, elevation

- **Spacing:** 4 px base scale: 4, 8, 12, 16, 24, 32, 48.
- **Panel padding:** 16. **Dense lists:** 8.
- **Radius:** 6 (controls), 10 (panels). No pill shapes except status chips.
- **Elevation:** borders, not shadows. A single shadow token is reserved for popovers.

### 2.4 Iconography

- **Lucide** icons at 16/20 px, 1.5 stroke.
- Ghost-class glyphs are custom minimal line icons:
  - Poltergeist: two curved arrows
  - Phantom: a door outline
  - Runaway: an infinity sign
  - Unmet response: a clock with a slash

### 2.5 Motion rules

| Motion | Rule |
|---|---|
| UI transitions | ≤ 160 ms, ease-out. No bounce. |
| Replay | Driven by simulated time. Default playback 1 simulated minute ≈ 1.5 s. Every animation corresponds to a trace event. |
| Lux aura | Opacity tracks the modelled lux. The sensor "report" pulse appears only when the sensor actually reports, so report latency is visible. |
| Reduced motion | With `prefers-reduced-motion`, replay becomes step-by-step with no tweening, and the auras become static fills. |
| Forbidden | Ambient particles and looping decorative animation |

## 2.7 Frontend styling implementation

The implementation uses React + Vite + Tailwind CSS 4 through the official Vite plugin. Tailwind is a rendering layer, not a second design system:

- `src/theme/tokens.ts` is the typed source of truth for both themes. `src/styles/index.css` maps those values into CSS variables and semantic Tailwind names such as `bg-bg`, `text-text`, `border-border`, `font-display`, and `font-mono`.
- Components use semantic utilities and typed variant recipes. Literal colours, arbitrary user-derived classes, remote font utilities, and `prose` defaults are not allowed.
- A small allow-list of custom CSS covers editor gutter synchronisation, native controls, SVG geometry, and browser behaviours that are materially clearer than utilities. The built-CSS scan applies to Tailwind output and those custom rules.
- Tailwind preflight is explicitly tested against buttons, textareas, focus rings, drawers, tabs, and reduced motion. The visual tokens, not preflight defaults, define the product.
- M8a's textarea editor and M8b's optional lazy CodeMirror editor share the same typed editor interface, so changing editor technology cannot change diagnostics or keyboard behaviour.
### 2.6 Component inventory and states

Every interactive component has **default, hover, focus-visible (2 px `--accent` ring), active, disabled and loading** states.

| Component | Variants / notes |
|---|---|
| Button | primary, secondary, ghost, danger; a keyboard shortcut hint is shown on hover |
| Chip | status: ok / warn / ghost / info |
| Code editor | M8a textarea with a gutter; optional lazy CodeMirror 6 only after the shell gate; inline diagnostics with line markers |
| Finding card | ghost class glyph, title, spec sentence, involved automations, "Replay" / "Fix" |
| Timeline | ticks = trace events; colour by channel; keyboard ←/→ steps, Home/End |
| Causal step row | `[time] [channel icon] event → effect`, with a "why" expander showing the matched trigger |
| Floorplan room | outline, name, entity glyphs, lux aura, cycle counter |
| Diff view | YAML patch with source line numbers |
| Assumptions drawer | environment parameters, ordering assumption A-ORD, explored bound |
| Toast / inline alert | only for errors needing action |

## 3. User journey and screen specifications

### Screen 0: Landing (`/`)

- **Hero:** "Find the ghosts that live between your automations." (Instrument Serif). In M8a, the replay area is a static labelled placeholder. In M8b, it may show a 6-second silent loop only after a real replay recording exists and the source is recorded in the journal.
- **Two primary actions:**
  - **Investigate the Hollow House** (sample)
  - **Bring your own automations**
- **Trust strip:**
  - "Runs entirely in your browser. Nothing is uploaded."
  - "Agrees with real Home Assistant on N/N tested scenarios": shown only when the harness has actually run, with a link to the report.
- **Footer:** what it supports, what it doesn't (coverage), and the GitHub link.

### Screen 1: Workspace (`/investigate`)

Three-pane layout plus a bottom timeline, desktop-first (≥1280 px).

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Hauntproof · Hollow House ▾      [Daylight|Séance]   Coverage 23/25 ⚠  ⓘ │
├──────────────┬───────────────────────────────────┬────────────────────────┤
│ SOURCES      │            HAUNTED TWIN            │ INVESTIGATION          │
│ ▸ automations│   ┌────────┬──────────┐            │ [Hold a séance ▶]      │
│   (YAML)     │   │Living  │ Hall     │            │ Budget 300 · seed 42   │
│ ▸ house spec │   │ 💡 ☀︎  │ 💡 👣    │            │ ── Findings ──         │
│   (EARS)     │   ├────────┴──────────┤            │ ⟲ Poltergeist: living  │
│ ▸ layout     │   │ Kitchen           │            │   light flips 4× /10min│
│              │   └───────────────────┘            │ 🚪 Hall light off while│
│ diagnostics  │                                    │   motion (single mode) │
├──────────────┴───────────────────────────────────┴────────────────────────┤
│ TIMELINE  ●──●──●───●──●──●──▶   21:00:00 → 21:04:12   [◀ ▶ ⏯ 1×]         │
└───────────────────────────────────────────────────────────────────────────┘
```

| Step | Behaviour |
|---|---|
| 2. Load sample | One click. Editors fill. Coverage chip appears. Twin lays out rooms from `layout.json`. |
| 3. Import YAML | Paste, drop a file, or open the file picker. Diagnostics appear inline. Unsupported constructs show a ⚠ gutter marker: "Modelled as unknown (non-deterministic): template trigger". |
| 4. Define house spec | EARS editor with autocomplete for entity IDs and pattern snippets. Parse errors give a position and the nearest pattern. |
| 5. Start investigation | "Hold a séance". The button shows live counters: sequences explored, time. A **Cancel** button is always available. |
| 6. Watch the simulation | In Séance mode the house dims. During the search the twin shows a faint "probe" pulse per explored sequence. It does not fake progress: the counters come from the worker. |
| 7. Discover a ghost | A finding card slides in: ghost glyph, plain-English title, the violated EARS sentence, and the involved automations. |

**Empty states**
- No YAML: "This house is suspiciously quiet. Load the Hollow House or paste your automations."
- No spec: "No house rules yet. Without them we can only listen for poltergeists (flapping devices). Add a rule →"
- 0 findings: "No ghosts found in 300 sequences of ≤20 events. That's a bound, not a blessing. See assumptions."

**Error states**
- YAML error: line and column, a snippet, and "We can't read this line. HA can't either, probably."
- Engine timeout: shows the explored bound reached and an option to raise the budget.
- Worker crash: "The séance was interrupted", a retry, and a copyable diagnostics blob with no user data.

### Screen 2: Ghost detail and replay (drawer over the workspace)

**8. Inspect the causal chain.** An ordered list, synchronised with the timeline. Example:

```
21:00:00  👣 motion on (living)            → ⚙ "Dark & motion → light on" fired
                                              why: state trigger binary_sensor.living_motion → on;
                                                   conditions: motion on ✔, lux 12 < 50 ✔
21:00:00  💡 light.living → on              → room lux model: 12 → 362 lx
21:00:02  ☀︎ sensor.living_lux reports 362  → ⚙ "Too bright → light off" fired
                                              why: numeric_state ABOVE 300 crossed
21:00:02  💡 light.living → off             → room lux: 362 → 12
21:00:04  ☀︎ sensor reports 12              → ⚙ "Dark & motion → light on" fired
                                              why: its 2nd trigger, numeric_state lux BELOW 50, crossed;
                                                   condition motion on ✔ (motion never cleared)
…         ⟲ flip 4 of 3 allowed in 10 min  ✖ violates: THE HOUSE SHALL NOT light.living FLIP MORE THAN 3 TIMES IN 10 minutes
```

**9. Replay the counterexample.**
- Play, pause, step, scrub.
- On the floorplan: the active automation's edge glows, the lux aura changes, the sensor report pulse fires, and the cycle counter increments.
- "Minimal: removing any step makes this ghost disappear" badge, shown only when the local-minimality check passed.

### Screen 3: Fix and verify (drawer tab)

**10. Apply the suggested fix.** Template cards with the diff, each showing:
- **Why this might work**
- **What it assumes:** for example, "own-light contribution 350 lx (from the environment model)"

**11. Verify the fix.**
- Click "Re-run séance".
- Result states:
  - ✅ "No violation in 300 sequences ≤20 events (same seed + 3 fresh seeds), under the stated assumptions"
  - ✖ "Ghost persists. The loop is slower (period 2 min 4 s) but still violates the rule."
  - ⚠ "New ghost introduced"
- P1: a side-by-side before/after replay of the identical command sequence, with the diverging step marked.

### Screen 4: Export

**12. Export results.**
- **Report (Markdown):** findings, counterexamples, assumptions, coverage, explored bounds, engine version, seed.
- **Patched YAML.**
- **JSON trace**, which can be replayed in the app.
- **Share link:** URL fragment only, with a size warning.

## 4. Responsive behaviour

| Width | Layout |
|---|---|
| ≥1280 px | Three panes + timeline |
| 900–1279 px | Sources collapse to a left drawer; twin and investigation side by side |
| <900 px (tablet/phone) | Single column with tabs: Twin · Findings · Sources. The timeline stays docked. Editing YAML on a phone is supported but not optimised. |

Requirement: there is no horizontal page scroll at any width.

## 5. Accessibility

- **Contrast:** WCAG 2.2 AA for all text. Focus rings are always visible.
- **Keyboard:** every action is reachable; the timeline is a `role="slider"` with `aria-valuetext` (time + event).
- **Screen readers:**
  - New findings are announced via `aria-live="polite"`.
  - Each causal step is a list item with full text. No information exists only in the SVG.
- **SVG:** rooms and glyphs have `<title>` and `aria-label`. The floorplan is supplementary to the textual causal chain.
- **Reduced motion and colour:** reduced-motion behaviour as in §2.5. There is no audio.

## 6. Performance budgets

| Metric | Budget |
|---|---|
| First load (gzip) | < 350 KB JS without the editor; CodeMirror is lazy-loaded |
| Main thread | Interactions < 100 ms; the engine always runs in the Web Worker |
| Investigation (Hollow House, default budget, mid-range laptop) | < 10 s, measured and published |
| Replay | 60 fps on a mid-range laptop |

## 7. Microcopy guide

- **Voice:** a calm investigator with a dry wit. Use at most one joke per screen, and never inside error recovery instructions.
- **Use "ghost" for a finding, "séance" for an investigation, and "exorcise" for applying a fix.** Technical terms (trigger, mode, `for:`) always appear verbatim, so HA users recognise them.
- **Never say:** "safe", "guaranteed", "AI-powered".
