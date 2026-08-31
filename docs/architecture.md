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
│ Event intake -> sanitizer -> generic context -> Mod     │
│       │              │              │           │       │
│       │              └──── AI boundary          │       │
│       ├──── opt-in capture                       │       │
│       └──── recent event buffer                  │       │
│                                                        │
│ Rule discovery -> HTML chunker -> full rule bundle     │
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
can be written only while an explicit capture is active.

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
- `mods/arnak`: first conservative enhanced game package.
- `apps/server`: loopback API, capture persistence, rule discovery, AI adapter, and WebSocket state.
- `apps/userscript`: thin read-only observation and Coach UI layer.
- `apps/devtools`: local inspection, capture, replay, rule, Mod, and settings workspace.

## Data flow

1. The userscript detects identity and posts an initial visible observation.
2. Transport observers copy response bodies asynchronously from `response.clone()` or XHR load
   events. The original browser objects are never replaced with parsed data.
3. The server validates the envelope. Production memory keeps only sanitized metadata and bounded
   visible context.
4. If capture is active, the unmodified observed payload is written locally with its safe form and
   visible-state diff.
5. The active Mod receives safe context/events only. Missing capabilities fall back to Generic Mode.
6. Coach requests load every normalized rule chunk in stable order, prepend the complete bundle,
   append the persisted conversation and current safe context, and call the configured provider.

## Storage

SQLite stores rule sources/chunks, Coach conversations/turns, and local settings. Captures stay as
inspectable JSON/JSONL files under `sessions/` so agents and humans can review evidence without a
database export. The default `.data/` and `sessions/` contents are ignored by Git.

## Network defaults

The server binds to `127.0.0.1` and allows only known BGA and local development origins. The
DevTools Vite server also binds to loopback. Exposing either service to a LAN is unsupported by
default and can leak captured sessions or provider access.
