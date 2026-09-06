# Architecture

## Goals

The V0.1 architecture optimizes for, in order: runnable, observable, recordable, replayable,
extensible, and then intelligent. A game without a Mod must still have useful rule conversations.

```text
┌──────────────────── BGA browser tab ────────────────────┐
│ identity | visible DOM | read-only transport observers  │
└──────────────────────────┬───────────────────────────────┘
                           │ HTTP / WebSocket, localhost
┌──────────────────────────▼───────────────────────────────┐
│ Local server (127.0.0.1:43127)                          │
│                                                        │
│ Event intake -> sanitizer -> generic context             │
│       │              │              │                   │
│       │              └──── AI boundary                  │
│       ├──── verified local Mod parser -> safe claims    │
│       ├──── opt-in capture + learning evidence          │
│       └──── recent safe event buffer                    │
│                                                        │
│ Rule discovery -> HTML/PDF parsers -> full rule bundle │
│ SQLite conversations -> stable prompt prefix -> Coach  │
└───────────────┬───────────────────────────────┬─────────┘
                │                               │
       DevTools :43128                 configured LLM API
```

## Trust boundaries

### BGA page

The userscript can observe page globals, visible DOM, and responses already delivered to the page.
It must return original `Response`/XHR behavior unchanged. It does not issue extra state requests,
alter payloads, automate UI, or hold provider credentials.

### Local event intake

Incoming page data is untrusted. Runtime schemas bound strings, event counts, and payload sizes. The
generic sanitizer copies allowlisted identity/visible fields and rejects unknown raw state. Raw data
can be written only while an explicit capture is active. A Mod must explicitly declare
`parser.requiresRawObservation` before it can receive raw input in normal mode. The userscript then
reads only same-game action endpoints and BGA notification endpoints; chat, table metadata,
analytics, other games, and lookalike hosts are excluded.

### AI egress

The LLM adapter accepts only a safe context, the complete indexed rule bundle, and persisted Coach
turns. It does not accept raw transport events. The stable system and rule prefix is repeated on
each request so compatible providers can reuse their prompt cache. A masked settings API prevents a
BGA tab or DevTools read from recovering the stored API key.

## Packages

- `packages/protocol`: transport and domain types plus runtime validation.
- `packages/core`: generic sanitizer, context store, Mod registry, visible diff, and replay model.
- `packages/rag`: rule extraction, semantic chunking, and SQLite-backed rule bundles.
- `packages/mod-sdk`: optional capability interfaces and helpers for game Mods.
- `mods/arnak`: conservative visible-text parser scaffold.
- `mods/yro`: capture-verified card, operation, score, and sprite mapping.
- `apps/server`: loopback API, capture persistence, rule discovery, AI adapter, and WebSocket state.
- `apps/userscript`: thin read-only observation and Coach UI layer.
- `apps/devtools`: local inspection, capture, replay, rule, Mod, and settings workspace.

## Data flow

1. The userscript detects identity and posts an initial visible observation.
2. Transport observers preserve original browser behavior. They copy response bodies only for an
   opted-in Developer Capture or a raw-enabled Mod's allowlisted game/notification endpoint.
3. The server validates the envelope. Production memory keeps only sanitized metadata and bounded
   visible context.
4. If capture is active, the unmodified observed payload is written locally with its safe form and
   visible-state diff. A learning journal accumulates raw entity paths and raw-to-visual mappings.
5. A raw-enabled Mod may inspect the transient envelope locally, but only its explicit public or
   current-player visibility claims are copied into safe context. Missing capabilities fall back to
   Generic Mode.
6. Rule discovery consumes Mod sources and visible BGA links, recursively checks bounded public
   HTTPS HTML/PDF candidates, and can add a complete rulebook after a summary is already cached.
7. Coach requests load every normalized rule chunk with official PDFs first, prepend the complete
   bundle, append a bounded selection of conversation messages and current safe context, and call the configured
   provider.

## Automatic companion

The userscript's opt-in scheduler reads table-scoped sanitized context, including bounded visible
action logs. It coalesces meaningful changes and excludes clocks and layout-only changes. A player
question preempts an automatic request through an AbortSignal and userscript transport cancellation;
the server propagates response disconnects to the provider and checks cancellation before persisting
the answer. Automatic/manual metadata survives SQLite restoration. Updating a rule bundle preserves
the conversation. Old snapshots are retained locally but excluded from subsequent prompt history,
which is limited to 16 turns and 24,000 question/answer characters.

The panel can read paginated indexed rule chunks and open sources directly. Speech synthesis and
optional recognition run in the browser; the local server has no audio endpoints. See
[companion mode](companion-mode.md) for browser support and scheduling limits.

## Visual fallback

The default observation path records visible semantic text plus exposed BGA image/background URLs,
element/container IDs, and normalized sprite crops. This is preferable to periodic whole-page
screenshots: it is smaller, more deterministic, and still identifies hover-enlarged cards through
their source asset. Screenshots are not currently sent to the provider. If added, they should be an
explicit on-demand supplement for spatial ambiguity, not the primary state model or a continuous
capture stream.

## Storage

SQLite stores rule sources/chunks, Coach conversations/turns, and local settings. Captures stay as
inspectable JSON/JSONL files under `sessions/` so agents and humans can review evidence without a
database export. `learning/evidence.jsonl` sits inside each opt-in session and never exists for
normal play. The default `.data/` and `sessions/` contents are ignored by Git.

## Network defaults

The server binds to `127.0.0.1` and allows only known BGA and local development origins. Rulebook
fetches accept public HTTPS only and reject private/reserved destinations after DNS resolution and
on every redirect. The DevTools Vite server also binds to loopback. Exposing either service to a LAN
is unsupported by default and can leak captured sessions or provider access.
