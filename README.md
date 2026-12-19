# BGA AI Coach

> We want players to spend less time fighting rulebooks and more time enjoying board games.

BGA AI Coach is a local-first, open-source **rules tutor and learning assistant** for
[Board Game Arena](https://boardgamearena.com/). It observes only what the current browser page
can already show, builds a local rule bundle, and offers persistent conversations for rules
explanations, state summaries, and gentle beginner hints.

The first capture-verified game is **YRO**, while **Lost Ruins of Arnak / 阿纳克神庙** remains a
conservative visible-text scaffold. Generic Mode is designed to remain useful for any BGA game
without a dedicated integration.

This is an independent community project. It is **not affiliated with, endorsed by, or officially
authorized by Board Game Arena** or any game publisher.

## Fair Play & Intended Use

BGA AI Coach is designed as a **rules tutor and learning assistant**.

Its purpose is to help players:

- learn unfamiliar board games faster;
- understand rules and icons;
- recall relevant rules during play;
- reduce onboarding friction;
- focus on enjoying the game.

It is **not designed to automate gameplay, exploit hidden information, or provide unfair
competitive advantages**.

The project should not:

- automatically perform game actions;
- modify BGA game requests or responses;
- expose information the current player is not normally allowed to see;
- impersonate players or operate autonomous BGA accounts;
- be used to cheat in ranked or competitive games.

Users are responsible for following Board Game Arena's current Terms of Service and Fair Play
rules. When in doubt, use the Coach for learning, friendly games, solo play, or post-game analysis
rather than competitive advantage.

> 本项目的目的，是降低桌游学习门槛，让玩家更快理解规则并享受游戏乐趣，而不是利用 AI 在竞技对局中作弊、自动操作或刷分。

See [docs/fair-play.md](docs/fair-play.md) for the project policy and contribution boundaries.

## Why

Modern board games often front-load a large rulebook, unfamiliar iconography, and many exceptions.
Pausing a live table to search a PDF is frustrating, but asking an automated agent to choose moves
crosses a different line. BGA AI Coach keeps the useful middle: explain the rule that matters now,
show what just changed, and leave the decision to the player.

## Screenshots

> Screenshots will be added after the first real BGA capture has been reviewed and redacted. The
> current DevTools UI is available locally at `http://127.0.0.1:43128` during development.

## Architecture

```text
BGA Browser Page
      |
      | thin, read-only userscript
      v
BGA AI Coach Local Server (127.0.0.1:43127)
      |
      +-- Generic Game Context
      +-- Rule Discovery + Full Rule Bundles
      +-- SQLite Coach Conversations
      +-- Visibility Filter
      +-- OpenAI-compatible LLM Provider
      +-- Opt-in Session Capture
      +-- Offline Replay
      `-- Optional Game Mods
```

The browser integration copies observable data from the normal BGA flow. It never modifies a
request or response, automatically clicks, submits actions, or calls extra game-state endpoints.
Before any context reaches an LLM provider it passes through an explicit visibility filter.

More detail: [architecture](docs/architecture.md) and
[BGA protocol notes](docs/bga-protocol-notes.md).

## Quick Start

Requirements: Node.js 22.5 or newer and pnpm 9 or newer.

```bash
git clone https://github.com/Yuiffy/bga-ai-coach.git
cd bga-ai-coach
pnpm install
pnpm dev
```

Development services:

- Local API and WebSocket: `http://127.0.0.1:43127`
- DevTools: `http://127.0.0.1:43128`
- Userscript development output: `apps/userscript/dist/bga-ai-coach.user.js`

The API binds to loopback only by default. Change `BGA_COACH_HOST` only when you understand that
doing so can expose local session data and provider credentials.

### Keep the local API running with PM2

PM2 runs only the backend as one process. It does not keep the DevTools or userscript development
watchers running.

```bash
pm2 start ecosystem.config.cjs
pm2 save
```

PM2 runs the TypeScript entry point without file watching, so a build is not required. The
configuration uses one process, caps the Node.js heap at 256 MB, and restarts the API if its
process memory exceeds 320 MB. Use `pm2 status bga-ai-coach-server` to check it and
`pm2 restart bga-ai-coach-server` to restart it.

## Userscript Installation

1. Install Tampermonkey or another compatible userscript manager.
2. Run `pnpm build` or keep `pnpm dev` running.
3. Open <http://127.0.0.1:43127/userscript/bga-ai-coach.user.js> in the browser and approve installation, or open `apps/userscript/dist/bga-ai-coach.user.js` directly.
4. Open a BGA game table. A small Coach button appears at the lower-right edge.

The userscript identifies the game/table/player, observes the current visible page and existing
`fetch`/XHR results without changing them, sends events only to localhost, and renders the compact
Coach panel. It does not contain or receive the configured LLM API key.

## Automatic Companion

The userscript's **自动陪玩** switch enables automatic introductions for new tables and short
explanations of observed player/opponent actions, relevant rules, and visible options. It remembers
the preference, combines rapid changes, and pauses for drafts, questions, microphone input, or a
background tab. Refreshing a table restores its conversation without repeating the introduction.
Automatic mode is off by default; when enabled it makes requests to the configured model without
requiring a question for each action.

The panel includes searchable indexed rule text, source links, citation lookup, conversation export,
adjustable commentary frequency/detail, and optional system-local speech synthesis. Microphone input
uses on-device recognition where supported; browser-managed online recognition requires an explicit
setting. Transcripts remain drafts until sent.

See [自动陪玩与语音](docs/companion-mode.md) for behavior, browser requirements, and verification limits.

## LLM Settings

Open DevTools, select **Settings**, and configure:

- Base URL, such as `http://127.0.0.1:11434` or another OpenAI-compatible endpoint;
- API key, if the provider requires one;
- model name.

The server uses the compatible `POST /v1/chat/completions` shape. BGA AI Coach does not require an
OpenAI-operated service. Settings remain in the local SQLite database; API keys are masked by all
read APIs and are never injected into the BGA page.

## Generic Mode

Every recognized game starts in Generic Mode, even when no Mod exists. It can:

- identify the game, table, locale, and current player when observable;
- inspect bounded visible page text and visible actions;
- retain exposed card/tile/token asset URLs, DOM identifiers, and sprite-sheet crop coordinates;
- keep a redacted recent-event timeline;
- discover visible and Mod-declared rule links, then index public HTML or PDF rulebooks;
- supply the complete normalized rule bundle as a stable prompt prefix;
- persist table-scoped Coach conversations in local SQLite;
- answer rules questions and summarize safe visible context.

Discovery keeps looking for richer sources after a summary or PDF has already been indexed.
Indexed PDFs are placed before summaries in the Coach rule bundle. If no usable source can be
verified, the UI says **No rule source found.**

### Rulebook Discovery and PDF Fallback

Automatic discovery is best-effort. It follows BGA help and publisher links to the matching game,
then looks for rulebooks, FAQs, errata, and player aids. Language-only document links and public
Google Drive/Dropbox downloads are supported. It prefers the player's language, then English,
and avoids downloading every translation of the same document. Navigation pages are excluded.
The public BGA game page also bootstraps an anonymous request for its dynamically loaded rule
catalogue. Only valid rule links for the matching game are used; temporary visitor cookies and the
request token stay within that BGA request and are never persisted or forwarded to publishers.
All indexed text is supplied to the Coach, including public abilities whose tooltip is closed;
an indexed bundle is not a guarantee that every rule or expansion is covered.
Different editions may appear in the same catalogue. The Coach must distinguish incompatible
editions and state when the table's edition or a card's complete ability is still unknown.

See the [six-game cold-cache audit](docs/rule-discovery-audit.md) for observed coverage and gaps.

Each discovery pass has a 45-second budget, with bounded redirects, document sizes, page counts,
and link depth. Previously attempted URLs have a five-minute cooldown; new visible links can
still add sources. The discovery API reports indexed, unavailable, and non-extractable sources.
External hosts are validated before each request and redirect, and connections use the validated
addresses. Loopback, private, link-local, reserved, and cloud-metadata addresses are rejected.
When a DNS proxy returns synthetic 198.18/15 addresses, the server resolves that public hostname
through Cloudflare's HTTPS DNS endpoint, then validates and pins the result.

Some sites, including BoardGameGeek file downloads, may require a signed-in browser or CAPTCHA.
BGA AI Coach does not bypass those controls or copy browser cookies into the local server. Download
the rulebook normally, then import the local PDF. Image-only PDFs need OCR before import:

```bash
pnpm --filter @bga-ai-coach/server rules:import -- --game yro --file "C:\absolute\path\YRO_rulebook.pdf" --title "YRO Official English Rulebook" --language en --source-url https://boardgamegeek.com/filepage/283886/yro-rulebook
```

The command extracts rule chunks into the local SQLite database. It does not copy the PDF into the
repository. The YRO Mod declares the stable BGG file page as its official English rulebook source;
the same command works for any recognized BGA game slug.

## Game Mods

Mods are optional, capability-based packages under `mods/<gameSlug>/`:

```text
No Mod       -> Generic Mode
Rules Mod    -> improved sources and terminology
Parser Mod   -> verified state interpretation
Derived Facts -> explainable, deterministic observations
Strategy Mod -> optional teaching prompts (never automatic play)
```

No capability is required. A missing or incomplete Mod must not disable Generic Mode.

`mods/yro` is capture-verified. It joins card instance IDs and `type_arg` definitions with visible
DOM cards and YRO's 10 by 6 sprite sheet, translates notification history into readable operations,
and builds a deterministic VP ledger. Its Parser declares `requiresRawObservation: true`, so only
YRO game-action and notification responses are read in normal mode. The Parser's raw input remains
local and transient; only explicit public/current-player visibility claims can reach the Coach.

`mods/arnak` is deliberately conservative: it currently recognizes only normalized, visible facts
covered by repository fixtures. Raw BGA field names will be added only after an opt-in capture is
reviewed. The project does not pretend that synthetic fixtures validate undocumented protocol
fields.

Generic Mode does not continuously upload whole-page screenshots. Structured DOM facts and
asset/sprite references are cheaper, stable across layout changes, and can identify cards hidden
behind hover-only enlargements. A future explicit, on-demand screenshot can supplement this data
when visual layout itself matters, but it should not replace parsing or become a background stream.

## Developer Capture

Raw capture is **off by default**. In DevTools, open **Capture** and choose **Start** to arm capture
for every open or subsequently opened BGA table. Play normally, then choose **Stop** to complete all
table sessions. Non-table BGA pages are ignored, and each `gameSlug + tableId` is written to its own
session directory:

```text
sessions/<gameSlug>/<session-id>/
  manifest.json
  initial/raw.json
  initial/safe.json
  events/000001.json
  snapshots/000001.json
  timeline.jsonl
  learning/evidence.jsonl
```

Where possible, DOM observations contain both the previous and current visible field map, plus a
`changedVisibleFields` diff. Captures can contain personal or table data. Review and redact them
before sharing or committing. Developer Capture records structured page and network observations;
it does not produce screen-recording video. The learning journal incrementally records candidate
raw entities (`id`, `type_arg`, `name`, and JSON path) and later correlations with visible element
IDs, BGA assets, and sprite crops. It is evidence for the Mod workflow, not self-modifying runtime
code.

## Replay

Replay a captured directory without opening BGA:

```bash
pnpm replay -- sessions/<gameSlug>/<session-id>
```

The DevTools **Replay** tab can load any session beneath the configured local sessions directory and
step through raw event metadata, safe state, and current Mod state.

## Developing a New Game Mod

1. Record and redact a representative session.
2. Run the workflow in [`skills/create-bga-game-mod/SKILL.md`](skills/create-bga-game-mod/SKILL.md).
3. Add `mods/<gameSlug>/` with only evidence-backed capabilities.
4. Add replay fixture tests for every interpreted field.
5. Mark uncertain fields as `unknown` or `TODO` instead of guessing.

See [mod development](docs/mod-development.md) for interfaces, fixtures, and review criteria.

## Privacy

By default:

- observed game data is sent only from the BGA tab to the local Coach Server;
- only Mods that explicitly require verified raw observation can read bounded game/notification
  responses in normal mode;
- raw events are not persisted unless Developer Capture is explicitly enabled;
- after AI features are enabled, only filtered context is sent to the user-configured LLM provider;
- nothing is uploaded to a server operated by this project's authors.

V0.1 has no hosted service, cloud account, telemetry, or account sync. Provider privacy terms still
apply to requests the user chooses to send.

## Limitations

V0.1 intentionally does not include:

- automatic moves, clicks, or BGA request submission;
- best-move search, bot accounts, table creation, or matchmaking;
- access to hidden or extra game state;
- complete support for every BGA game or a complete Arnak parser;
- a vector database or mandatory embeddings;
- cloud accounts, sync, SaaS, payments, or mobile support.

Automatic rules discovery is best-effort because BGA games do not share one guaranteed public rules
URL and some external rulebooks require browser authentication. Unknown fields are discarded in
Generic Mode rather than sent to an LLM.

## Contributing

Contributions are welcome when they preserve the read-only, learning-first boundary. Include tests
and evidence for new protocol fields, document the source and license of third-party material, and
never commit captured personal data, copyrighted rulebook text without permission, or provider
credentials.

Before opening a change:

```bash
pnpm check
```

## License

Code in this repository is licensed under the permissive [MIT License](LICENSE). Game names,
artwork, rules, and Board Game Arena trademarks belong to their respective owners and are not
included under the project's code license. See the
[third-party license review](docs/third-party-licenses.md) for the current dependency audit.
