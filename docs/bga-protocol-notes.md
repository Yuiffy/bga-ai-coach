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
are not stable enough for Generic Mode to trust. The userscript records such a value only during
explicit Developer Capture; production context uses identity and visible DOM instead.

### Fetch

The observer calls the original `fetch`, returns its original `Response`, and inspects a clone in a
detached task. It never changes input, headers, body, status, or timing intentionally.

### XMLHttpRequest

The observer adds `load` listeners to requests already initiated by the page. It records bounded
response data only after completion and does not call `open`, `send`, or `setRequestHeader` itself.

### Notifications and WebSockets

BGA notification/Centrifuge internals vary. V0.1 does not monkey-patch an undocumented event bus or
replace the WebSocket constructor. Visible DOM changes still provide a generic, read-only event
trail. Dedicated observers can be added after capture evidence proves a stable, non-invasive hook.

## Adding a protocol field

Every interpreted field needs a redacted fixture showing the source event, the visible before/after
state when applicable, and a parser test. If visibility cannot be established, mark it `unknown` and
exclude it from safe context.
