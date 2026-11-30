---
inclusion: fileMatch
fileMatchPattern: "apps/web/**"
---

# Frontend engineering

This steering file governs the React + Vite + Tailwind implementation in `apps/web`. It complements `ui-design.md`: that file defines the visual language; this file defines how the product stays honest, maintainable, fast, and accessible.

## Application boundaries

- Keep the app client-only. Do not add a backend, analytics, runtime AI call, live Home Assistant connection, MCP client, or external asset origin.
- Treat YAML, EARS text, layout JSON, entity IDs, and engine output as data. Render them as text or values from typed view models. Never evaluate, interpolate, or inject user strings as HTML, CSS, SVG markup, selectors, or class names.
- Components call typed service interfaces. They do not import `parseAutomations`, worker constructors, mocks, or engine internals directly.
- Services return explicit states: unavailable, idle, running, done, timeout, failed. No component invents a result, progress value, replay step, or success claim.
- Production builds contain only production adapters. Mock adapters are development/test dependencies with a unique marker and are excluded by the build graph and output scan.

## React structure

Use feature folders with a predictable split:

```text
src/
  app/              route, providers, error boundary
  components/       buttons, chips, drawers, editors, typography, icons
  features/
    landing/
    sources/
    investigation/
    replay/
    fixes/
    export/
  services/          interfaces and adapters
  state/             reducers, persistence, URL fragment state
  theme/             typed token table and theme hook
  styles/            Tailwind entry, tokens, fonts, small allow-listed CSS
  worker/            worker protocol and client
```

Prefer pure view-model helpers and reducers over effects containing business rules. Effects may connect to services, timers, browser storage, media queries, and worker ports only. A feature's public component should be testable with injected services and data.

## Tailwind contract

Use Tailwind CSS 4 through the Vite plugin. The CSS entry owns `@import "tailwindcss"`, semantic `@theme inline` mappings, theme variables, and the reduced-motion rule. The typed token table and CSS variables are the source of truth.

Allowed semantic utility vocabulary includes `bg-bg`, `bg-surface`, `bg-surface-2`, `text-text`, `text-text-2`, `text-text-3`, `text-accent`, `text-ghost`, `text-warn`, `text-ok`, `border-border`, `font-display`, `font-sans`, and `font-mono`. Do not construct utilities from YAML values or user input. Prefer typed recipe functions for variants.

Keep custom CSS small and named. It is allowed for synchronized editor gutters, SVG floorplan geometry, native controls, and browser behaviours that are materially clearer than utilities. Every custom rule is covered by the banned-style and contrast scans.

## Interaction contracts

- Every drawer, dialog, popover, tablist, disclosure, and slider has an explicit focus strategy, Escape behaviour, focus return target, accessible name, and screen-reader state.
- Every async operation has idle, pending, success, timeout, failure, and cancellation behaviour where applicable. Cancellation invalidates stale messages.
- Live regions announce only meaningful changes. Do not announce every trace tick or progress counter.
- The SVG twin supplements the causal list. A keyboard or screen-reader user must get the same event, effect, and why information without the SVG.
- Reduced motion changes replay to discrete steps and removes UI transitions. It does not remove evidence.
- Mobile is a designed mode, not a compressed desktop. At widths below 900 px, use the Twin/Findings/Sources tabs and keep the timeline controls reachable.

## Quality gates

Before a frontend task is considered complete, run the smallest relevant unit/property tests, then the web typecheck and build. At milestone boundaries run the Playwright keyboard flow, axe scan, reduced-motion check, viewport sweep, CSP/no-network check, and production mock exclusion scan. Record only measured performance or agreement results.
