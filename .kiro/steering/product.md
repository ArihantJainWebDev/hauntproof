---
inclusion: always
---

# Hauntproof: product

Source: docs/planning/02 (identity, users, claims policy, non-goals), 05 §7 (voice).

## Identity

- **Name:** Hauntproof
- **Tagline:** *Find the ghosts that live between your automations.*
- **Category:** Kiroween 2026, Frankenstein.
- **Product:** Given a home's Home Assistant automations and a short house specification written in EARS, Hauntproof simulates real-world event sequences on HA's timing semantics and a physical-environment model. It returns the shortest replayable sequence in which automations interact to break the specification, and it re-checks a proposed fix within stated bounds.
- **It is not:** a YAML validator, a linter, an AI assistant, or a single-automation tester.

## Plain-language explanation

Each rule looks fine alone. "If it's dark, turn the light on" and "if it's bright, turn the light off" fight through the room: the light makes the room bright, the second rule switches it off, the room goes dark, the first rule switches it on again. Hauntproof plays out many possible evenings in a simulated house, finds the shortest story where the rules fight, shows it step by step, and checks whether a fix stops it.

## Users

| User | Job to be done |
|---|---|
| HA power user (primary) | "Something in my house keeps flipping. Why?" / "Will my new automation fight the old ones?" |
| Installer / integrator | Hand a client a house whose automations don't fight. Run the house spec, export a report. |
| Blueprint author | Check that a blueprint doesn't loop with common companions. |

Unvalidated assumptions, stated openly: users will write EARS house specs; safety-relevant misconfigurations are common; installers would use the tool.

## Ghost classes

Mapping by monitor kind: Stability → poltergeist, Invariant → phantom, Response → unmet response, cascade bound → runaway.

- **Poltergeist:** a device flapping (flips too often in a window).
- **Phantom:** a state-driven (Invariant) violation: the house is in a state the spec forbids while a guard holds (e.g. a door left unlocked against the house spec, or the hall light off while motion is on). The motion-light premature-off ghost is a phantom.
- **Runaway:** a cascade exceeding the bound (RunawayLoop).
- **Unmet response:** a required response that does not happen within its window.

The two P0 ghosts on the Hollow House are the lux feedback loop and the motion-light premature-off ghost (`single` mode).

## Claims policy (frozen, from 02 §8)

| Allowed | Forbidden |
|---|---|
| "Searches N event sequences of up to K events" | "Proves your home is safe" |
| "Agrees with real Home Assistant on the M scenarios we tested (results in repo)" | "Fully compatible with Home Assistant" |
| "A minimal counterexample: removing any step makes the violation disappear" | "First tool to …" |
| "In our pre-registered benchmark, X vs Y" (only if run) | Any number not reproducible from the repo |

Ground rules: no fake features, no unverified numbers. Never write "proves your home is safe". See also `limitations.md`.

## Non-goals

- Full HA compatibility, Jinja evaluation, and integrations beyond the supported entity domains.
- Writing to a live HA instance.
- Accounts, a backend, or storing user data.
- An LLM anywhere in parsing, simulation, checking or fixing.
- Claims of safety or proof.

## Microcopy voice

- A calm investigator with dry wit. At most one joke per screen, never inside error-recovery instructions.
- "ghost" = a finding, "séance" = an investigation, "exorcise" = applying a fix.
- Technical terms (trigger, mode, `for:`) always appear verbatim so HA users recognise them.
- Never say: "safe", "guaranteed", "AI-powered".
