# Fair Play Policy

BGA AI Coach exists to reduce the friction of learning board games. Its default product behavior is
rules explanation, phase explanation, visible-state summarization, and gentle reminders. The player
must still understand the choice and perform every action.

## Allowed project scope

- Explain a rule or icon using a cited rules source.
- Summarize information already visible to the current player.
- Recall the recent visible event sequence.
- Point out a requirement, timing window, or upcoming phase.
- Support learning games, friendly games, solo play, and post-game review.

## Out of scope

- Clicking, submitting, or scheduling BGA actions.
- Modifying or replaying BGA requests or responses.
- Polling extra game endpoints for additional state.
- Reading hidden information or inferring it from data not exposed to the player.
- Running autonomous BGA accounts.
- Ranking actions, solving positions, or presenting a best move for competitive play.

Rules and platform policies can change. Users remain responsible for BGA's current Terms of Service
and Fair Play rules. Maintainers should not claim official approval unless BGA supplies explicit,
verifiable authorization in the future.

## Engineering enforcement

The userscript is an observation and display layer. The local server accepts events but has no BGA
credentials or game-action endpoint. All AI calls consume `GenericGameContext` after
`sanitizeForCoach()`, never a raw transport payload. Unknown visibility is denied by default.

Developer Capture is the only path that persists raw observations. It requires an explicit local
start action, shows an active status, and stops independently of AI features. A capture-verified Mod
may transiently parse bounded same-game/notification responses, but its raw envelope is never an AI
input and is discarded after local parsing when capture is off.
