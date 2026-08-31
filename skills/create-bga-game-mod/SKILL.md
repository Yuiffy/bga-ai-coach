---
name: create-bga-game-mod
description: Create or extend a BGA AI Coach game Mod from a redacted Developer Capture session, using replay evidence and visible DOM diffs instead of guessing undocumented BGA fields.
---

# Create a BGA Game Mod

Build an evidence-backed optional Mod under `mods/<gameSlug>/`. Preserve Generic Mode and the
project's learning-only, read-only Fair Play boundary.

## Required inputs

Use a redacted capture beneath `sessions/<gameSlug>/<session-id>/`. Read
`docs/mod-development.md`, `docs/fair-play.md`, and the interfaces in `packages/mod-sdk` before
editing. If the capture or manifest is missing, stop before inventing protocol fields; a Rules-only
Mod is still valid.

## Evidence workflow

1. Read `manifest.json`, including identity, schema version, capture settings, and provenance.
2. Read `initial/raw.json` and `initial/safe.json`. Treat raw data as untrusted and potentially
   private; do not paste it into prompts, issues, or source comments.
3. Inventory events by `source`, `eventName`, endpoint, and payload shape. Cluster shapes without
   assuming semantically similar names share meaning.
4. Compare each candidate event with `visibleBefore`, `visibleAfter`, and
   `changedVisibleFields`. Prefer repeated transitions over one-off correlations.
5. Identify possible round, phase, active player, player resources, cards, workers, locations,
   tracks, and recent actions only where the capture supplies visible evidence.
6. Consult the current BGA Game Help or another permitted rules source for terminology and legal
   timing. Rules explain meaning; they do not prove transport field names.
7. If a publicly accessible BGA client source is available, record its URL, revision, and license
   before using it as secondary evidence. Do not copy code with an incompatible or unknown license.
8. Write an evidence table in the Mod source or fixture metadata: source shape, visible effect,
   confidence, visibility, and fixture reference.

## Implementation

1. Create or update `mods/<gameSlug>/` with a manifest and only the capabilities supported by the
   evidence: `rules`, `parser`, `derived`, and/or `strategy`.
2. Pass raw observations through parser and visibility filtering before constructing Mod state.
   The LLM-facing state must contain only public or current-player-visible facts.
3. Preserve unconfirmed meanings as `unknown` values or explicit `TODO` evidence entries. Do not
   use plausible names, game knowledge, or intuition to fabricate a mapping.
4. Add small redacted replay fixtures. Mark every fixture as `capture-verified`,
   `public-source-derived`, or `synthetic`; synthetic fixtures test framework behavior only.
5. Add tests that replay initial state and each relevant event, asserting both expected transitions
   and rejection of unknown/hidden fields.
6. Run `pnpm test`, `pnpm typecheck`, and the target session through
   `pnpm replay -- <session-directory>`.

## Completion report

List verified fields, unknown fields, evidence sources, fixture coverage, and remaining human
checks. Never describe a field as verified when it is supported only by a synthetic fixture or a
name guess.
