# Game Mod Development

Game Mods improve interpretation without replacing Generic Mode. A Mod can expose any subset of
rules, parser, derived-fact, or strategy-teaching capabilities.

## Required properties

- A manifest with a stable game slug and version.
- No raw event access at the LLM boundary.
- `parser.requiresRawObservation: true` only when capture evidence proves raw input is necessary.
- Evidence references for every BGA-specific field.
- Replay fixture tests for parsed state transitions.
- `unknown` or `TODO` for ambiguous fields.
- No action submission, automatic clicking, or hidden-information access.

## Capability progression

Start with a Rules Mod and terminology. Add a Parser only after a capture maps raw events to visible
state. Derived facts must be deterministic and explainable from safe state. Strategy support, if
ever enabled, should teach concepts and constraints rather than rank moves.

## Workflow

Use [`skills/create-bga-game-mod/SKILL.md`](../skills/create-bga-game-mod/SKILL.md) with a redacted
capture directory. The skill clusters event shapes, compares DOM diffs, consults rules/client
sources, reads `learning/evidence.jsonl` when present, scaffolds the Mod, and writes replay fixtures.
The journal can join a raw entity seen early with a visual element seen later, but human review
remains required before a field is treated as verified.

Parser state may contain local diagnostic detail, but the AI boundary consumes only
`visibilityClaims` accepted by `sanitizeForCoach()`. Claims must be public or current-player data
with visible or verified-Mod evidence. Never copy an entire raw object into a claim.

## Fixture metadata

Each fixture should state:

- whether it is synthetic, public-source-derived, or capture-verified;
- the capture/session identifier when shareable;
- which player-visible evidence establishes visibility;
- the expected state before and after the event;
- unknown keys intentionally preserved or discarded.

Synthetic fixtures validate framework behavior only. They must not be presented as evidence that a
particular undocumented BGA field name is correct.
