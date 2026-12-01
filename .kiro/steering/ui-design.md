---
inclusion: fileMatch
fileMatchPattern: "apps/web/**"
---

# UI design

Source: docs/planning/05 (all sections).

## Principles

1. An investigation instrument, not a Halloween card: calm, precise, dark. The horror comes from what the evidence reveals.
2. Every pixel explains causality (what fired, what changed in the room, what reacted, which rule broke). Remove anything that does not.
3. The spooky layer is functional and optional. **Daylight** is a clean report mode. **Séance** dims the house and lets the trace "haunt" the floorplan during replay.
4. Honesty is visible. Coverage, explored bounds and assumptions are one click away.
5. Mischief with clarity: a little wit in microcopy and error states, never at the cost of what to do next.

**Banned:** gradient blobs, glassmorphism, neon everywhere, fake progress bars, charts without a decision attached, skull icons, dripping-blood fonts, autoplaying sound.

## Color tokens

| Token | Séance (dark) | Daylight (light) | Use |
|---|---|---|---|
| `--bg` | `#0B0D10` | `#F7F7F5` | App background |
| `--surface` | `#12151A` | `#FFFFFF` | Panels |
| `--surface-2` | `#181C22` | `#F0F0EC` | Raised / hover |
| `--border` | `#262B33` | `#DEDED8` | Hairlines |
| `--text` | `#E6E8EB` | `#17191C` | Primary text |
| `--text-2` | `#9AA3AE` | `#4F5661` | Secondary |
| `--text-3` | `#6B7480` | `#7A808A` | Metadata (large or bold only on dark) |
| `--accent` | `#5EEAD4` | `#0F766E` | Focus, active step, primary action |
| `--ghost` | `#F87171` | `#B91C1C` | Violations, ghosts |
| `--warn` | `#FBBF24` | `#B45309` | Over-approximations, assumptions |
| `--ok` | `#4ADE80` | `#15803D` | Re-verified, no violation in bound |
| `--env-lux` | `#FDE68A` | `#A16207` | Illuminance channel |
| `--env-temp` | `#FB923C` | `#C2410C` | Temperature channel (P1) |
| `--auto` | `#A78BFA` | `#6D28D9` | Automations |
| `--time` | `#60A5FA` | `#1D4ED8` | Timers, delays, `for:` |

Colour is never the only signal: pair it with an icon and a text label.

## Typography

| Role | Font | Size / line height |
|---|---|---|
| Display (landing title, ghost names), at most 3 elements per screen | Instrument Serif | 40/44, 28/32 |
| UI text (tabular numerals for times) | Inter | 14/20 body, 13/18 dense, 12/16 meta |
| Code, entity IDs, YAML (entity IDs always mono) | JetBrains Mono | 13/20 |

## Spacing, radius, elevation, icons

- Spacing scale (4 px base): 4, 8, 12, 16, 24, 32, 48. Panel padding 16, dense lists 8.
- Radius 6 (controls), 10 (panels). No pills except status chips.
- Borders, not shadows. One shadow token reserved for popovers.
- Lucide icons at 16/20 px, 1.5 stroke. Custom ghost glyphs: Poltergeist = two curved arrows, Phantom = door outline, Runaway = infinity sign, Unmet response = clock with a slash.

## Motion

- UI transitions ≤ 160 ms, ease-out, no bounce.
- Replay is driven by simulated time. Default 1 simulated minute ≈ 1.5 s. Every animation corresponds to a trace event.
- Lux aura opacity tracks modelled lux. The sensor "report" pulse appears only when the sensor actually reports.
- `prefers-reduced-motion`: replay becomes step-by-step with no tweening, auras become static fills.
- Forbidden: ambient particles and looping decorative animation.

## Components

Every interactive component has default, hover, focus-visible (2 px `--accent` ring), active, disabled and loading states.

Button (primary, secondary, ghost, danger; shortcut hint on hover), Chip (ok / warn / ghost / info), Code editor (CodeMirror 6 with inline diagnostics; textarea with gutter in P0-Lite), Finding card (glyph, title, spec sentence, involved automations, Replay / Fix), Timeline (ticks = trace events, ←/→ step, Home/End), Causal step row (`[time] [channel icon] event → effect` with a "why" expander), Floorplan room (outline, name, entity glyphs, lux aura, cycle counter), Diff view (YAML patch with source line numbers), Assumptions drawer (environment parameters, A-ORD, explored bound), Toast / inline alert (errors needing action, with the action in the toast; also a confirmation for a download, which has no other visible feedback. A toast never carries the only copy of a result). Command menu (⌘K / Ctrl+K: every command is also reachable without it).

## Screens

- **Landing (`/`):** hero "Find the ghosts that live between your automations." with a 6-second silent loop of a real replay. Two actions: "Investigate the Hollow House" and "Bring your own automations". Trust strip: "Runs entirely in your browser. Nothing is uploaded." and "Agrees with real Home Assistant on N/N tested scenarios" **only when the harness has actually run**, linking to the report. Footer: what it supports, what it doesn't, GitHub link.
- **Workspace (`/investigate`):** desktop-first (≥1280 px). Three panes (Sources: automations YAML, house spec EARS, layout, diagnostics; Haunted twin; Investigation: "Hold a séance", budget and seed, findings) plus a bottom timeline. Header has the Daylight|Séance toggle and coverage chip.
  - Unsupported constructs show a ⚠ gutter marker: "Modelled as unknown (non-deterministic): template trigger".
  - The séance button shows live counters from the worker (sequences explored, time) and a Cancel button is always available. Never fake progress.
  - A finding card shows glyph, plain-English title, violated EARS sentence, involved automations.
- **Ghost detail and replay (drawer):** ordered causal chain synchronised with the timeline, each step showing the matched trigger and condition results. Play, pause, step, scrub. On the floorplan: active automation edge glows, lux aura changes, sensor report pulse, cycle counter increments. The "Minimal: removing any step makes this ghost disappear" badge appears only when the local-minimality check passed.
- **Fix and verify (drawer tab):** template cards with diff, "Why this might work" and "What it assumes". Results: ✅ "No violation in 300 sequences ≤20 events (same seed + 3 fresh seeds), under the stated assumptions"; ✖ "Ghost persists. The loop is slower (period …) but still violates the rule."; ⚠ "New ghost introduced". Before/after side-by-side replay is P1.
- **Export:** Markdown report (findings, counterexamples, assumptions, coverage, explored bounds, engine version, seed), patched YAML, JSON trace, share link (URL fragment only, with a size warning).

## Empty and error states

- No YAML: "This house is suspiciously quiet. Load the Hollow House or paste your automations."
- No spec: "No house rules yet. Without them we can only listen for poltergeists (flapping devices). Add a rule →"
- 0 findings: "No ghosts found in 300 sequences of ≤20 events. That's a bound, not a blessing. See assumptions."
- YAML error: line and column, a snippet, and "We can't read this line. HA can't either, probably."
- Engine timeout: show the explored bound reached and an option to raise the budget.
- Worker crash: "The séance was interrupted", a retry, and a copyable diagnostics blob with no user data.

## Responsive

| Width | Layout |
|---|---|
| ≥1280 px | Three panes + timeline |
| 900–1279 px | Sources collapse to a left drawer; twin and investigation side by side |
| <900 px | Single column with tabs: Twin · Findings · Sources. Timeline stays docked. |

No horizontal page scroll at any width.

## Accessibility

- WCAG 2.2 AA for all text. Focus rings always visible.
- Every action reachable by keyboard. The timeline is `role="slider"` with `aria-valuetext` (time + event).
- New findings announced via `aria-live="polite"`. Each causal step is a list item with full text. No information exists only in the SVG.
- SVG rooms and glyphs have `<title>` and `aria-label`. The floorplan supplements the textual causal chain.
- No audio.
- Security: entity IDs render as text, SVG built from our own components, never user markup.

## Performance budgets

| Metric | Budget |
|---|---|
| First load (gzip) | < 350 KB JS without the editor; CodeMirror lazy-loaded |
| Main thread | Interactions < 100 ms; engine always in the Web Worker |
| Investigation (Hollow House, default budget, mid-range laptop) | < 10 s, measured and published |
| Replay | 60 fps on a mid-range laptop |

## Tailwind implementation rules

The UI uses Tailwind CSS 4 with the official Vite plugin. Tailwind does not replace the design system: the token table above remains the source of truth and is exposed as CSS custom properties for both themes.

- The stylesheet entry imports Tailwind, defines the semantic `@theme` mappings, and defines only the two root theme variable sets. Do not introduce a second colour palette in a Tailwind config.
- Prefer semantic utilities (`bg-bg`, `bg-surface`, `text-text`, `text-text-2`, `border-border`, `font-display`, `font-sans`, `font-mono`) over arbitrary values. Literal colours in JSX are a review failure.
- Use component recipes for repeated patterns such as buttons, chips, panes, evidence cards, drawers, and editor rows. Keep variants typed and explicit; do not build class names from untrusted user text.
- Use CSS modules or a local stylesheet only for the textarea/gutter scroll relationship, SVG geometry, native range input details, and other cases where utility classes would make behaviour less clear. Those exceptions remain subject to the built-CSS banned-style scan.
- Tailwind preflight must be reviewed against textarea, button, focus, and reduced-motion requirements. Every interactive component still needs default, hover, focus-visible, active, disabled, and loading states.
- Do not use Tailwind arbitrary `url()` values, remote font utilities, `prose` defaults, gradients, backdrop blur, text shadows, infinite animations, or unbounded z-index values.
- Purge/content scanning must cover only tracked source files. User YAML, house specs, entity IDs, and imported strings are never used to generate classes.

## Frontend phase boundary

M8a is the polished shell: landing, responsive workspace, real parser diagnostics, file/sample ingestion, honest run states, findings, coverage, assumptions, themes, persistence, and the complete accessibility/security gate. M8a placeholders are visibly static and never imply that replay, fixes, export, or the real engine already work.

M8b is the haunted twin: worker integration, SVG floorplan, causal replay, timeline, fix/re-verify, exports, and share links. The shell contracts must let M8b replace services without rewriting the screen components.
