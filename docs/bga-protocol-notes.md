# BGA Protocol Research Notes

These notes distinguish observed patterns from assumptions. They are not an official BGA protocol
specification.

## Research boundary

The project may study publicly available clients and prior interoperability research to understand
where a browser can passively observe data. Third-party code is not copied unless its license is
compatible and attribution obligations are satisfied.

One useful research reference is
[`pocc/bga_stockfish`](https://github.com/pocc/bga_stockfish). Its protocol investigation motivates
looking at initial game data, BGA notifications, and existing browser transports. Its implementation
is not a source dependency for BGA AI Coach. Record the checked revision and license before using
any implementation detail.

License check performed on 2026-08-31: revision
[`c3e89d5d6bbb3ec156302097be6d0c8711c09fae`](https://github.com/pocc/bga_stockfish/commit/c3e89d5d6bbb3ec156302097be6d0c8711c09fae)
has no repository license detected by GitHub and no `LICENSE`, `LICENCE`, `COPYING`, or `NOTICE` file
in its tree. BGA AI Coach therefore uses only the high-level research direction named above and
copies no source, fixture, or protocol implementation from that repository.

## Evidence levels

- **Verified capture**: present in a redacted session and covered by a replay fixture.
- **Public client source**: readable in a publicly licensed client, but not yet capture-verified.
- **Generic browser behavior**: standard `fetch`, XHR, WebSocket, or DOM semantics.
- **Unknown**: undocumented or ambiguous; do not parse or send to the Coach.

## V0.1 observers

### Initial page state

Some BGA clients expose a `g_gamedatas`-like global during initialization. The exact name and shape
are not stable enough for Generic Mode to trust. The userscript reads such a value during explicit
Developer Capture or for a capture-verified Mod that declares `requiresRawObservation`. A Parser
must map it to explicit visibility claims; the unfiltered value never enters generic or AI context.

### Fetch

The observer calls the original `fetch`, returns its original `Response`, and inspects a clone in a
detached task. It never changes input, headers, body, status, or timing intentionally. In normal
raw-Mod mode it reads only same-game action or notification endpoints. Developer Capture remains
broader by design and must be reviewed before sharing.

### XMLHttpRequest

The observer adds `load` listeners to requests already initiated by the page. It records bounded
response data only after completion and does not call `open`, `send`, or `setRequestHeader` itself.

### Visible visual assets

The DOM observer records exposed card/tile/token image URLs and CSS backgrounds, semantic element
IDs, container IDs, and sprite-sheet position/size. Asset URLs must use HTTPS on a BGA-owned host;
credentials, query strings, and fragments are removed. For percentage-based sprite sheets, the
observer derives bounded row/column coordinates. This provides card-face evidence without assuming
that the currently enlarged or hovered image is visible.

### Notifications and WebSockets

BGA notification/Centrifuge internals vary. V0.1 does not monkey-patch an undocumented event bus or
replace the WebSocket constructor. Visible DOM changes still provide a generic, read-only event
trail. Dedicated observers can be added after capture evidence proves a stable, non-invasive hook.

## Adding a protocol field

Every interpreted field needs a redacted fixture showing the source event, the visible before/after
state when applicable, and a parser test. If visibility cannot be established, mark it `unknown` and
exclude it from safe context. During Developer Capture, `learning/evidence.jsonl` records candidate
entity fields and JSON paths, then emits a correlation when a matching visible ID, dataset value,
name, asset, or sprite crop appears in the same or a later event. Correlation is evidence to review,
not automatic proof of visibility or meaning.

## YRO verified mapping

The redacted YRO fixture verifies instance IDs such as `yroCard-53`, card definitions keyed by
`type_arg`, and a `Cards.jpg` sheet rendered at `1000% 600%`. The public client and capture agree on
`index = type_arg + 1 - 100`, laid out on a 10 by 6 grid. Notification history supplies operation
types such as draw, discard, recruit, placement, counters, combat value, resource gain, and VP gain;
the Mod deduplicates repeated history packets before producing translated summaries and scoring.
