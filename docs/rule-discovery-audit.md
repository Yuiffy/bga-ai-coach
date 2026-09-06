# Automatic Rule Discovery Audit

Date: 2026-09-06.

Six games were sampled from a player history with the user's authorization. Each discovery run
started with an empty in-memory RuleStore and only the BGA game slug and `zh-cn` locale. No Mod,
manually supplied rule link, imported PDF, or existing cache was available. All games used the
same discovery implementation and one 45-second pass.

The initial failure was an inability to explain both MacDonald and Fergusson in Clans of
Caledonia. Static BGA HTML frequently contains only a summary: most document links arrive through
the dynamically loaded public rule catalogue. Additional failures involved mislabeled HTML,
stale PDF redirects, legacy HTTP links, and inaccessible preferred-language downloads.

## Cold-Cache Results

Character counts below are extracted rule text, before prompt formatting. Timings include failed
sources and optional supplement discovery; they are individual observations, not benchmarks.

| Game                | Time | Sources / chunks | Characters | Main document acquired                                                |
| ------------------- | ---: | ---------------: | ---------: | --------------------------------------------------------------------- |
| Clans of Caledonia  | 45 s |          8 / 109 |    130,124 | Traditional Chinese full manual, plus publisher FAQ and other sources |
| Great Western Trail | 41 s |           5 / 94 |    118,012 | Japanese first-edition manual, second-edition appendix and solo rules |
| YRO                 | 20 s |           2 / 23 |     21,756 | French publisher manual                                               |
| Parks               | 23 s |           2 / 49 |     44,659 | English second-edition manual                                         |
| Lost Ruins of Arnak | 45 s |           2 / 49 |     69,637 | Ukrainian manual after stale or unavailable alternatives              |
| Luthier             | 23 s |           2 / 80 |     98,081 | English main manual                                                   |

Representative public sources:

- [Clans of Caledonia manual](https://karma-games.com/wp-content/uploads/2019/08/Caledonia_Rules_CN_CC15_dc52_web-min.pdf)
  and [publisher FAQ](https://karma-games.com/clans-of-caledonia/faq/).
- [Great Western Trail first-edition manual](https://www.arclight.co.jp/ag/errata/GWT_Rules_JPN_r2_web.pdf).
- [YRO manual](https://www.dontpanicgames.com/static/Regles%20YRO_mars2026.pdf).
- [Parks second-edition manual](https://cdn.shopify.com/s/files/1/1898/8501/files/Rulebook-06-spreads.pdf?v=1737471096).
- [Arnak manual](https://lordofboards.com.ua/content/files/pravila-79578508.pdf).
- [Luthier main manual](https://gamers-hq.de/media/pdf/eb/e4/bf/Luthier_Main_Rulebook_COMPRESSED.pdf).

## Answer Checks

The configured `gpt-5.6-luna` provider was tested through the production CoachService. For the five
games below, each test used exactly its first-pass rule bundle with further network discovery
disabled. Only public rules and the test question were sent; player history and table context
were not part of these model requests.

| Game                | Question scope                                                                               | Observed result                                                              |
| ------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| YRO                 | Frontline combat strength, ties, ninth card / 40-point end trigger                           | Explained all three with manual citations                                    |
| Parks               | Campfire use, player-count setup, relighting, final remaining hiker                          | Explained second-edition behavior with citations                             |
| Arnak               | Immediate artifact use versus later activation, notebook restriction, guardians at round end | Explained all four with manual citations                                     |
| Luthier             | Performance versus repair, inspiration, Broadwood / Guadagnini family abilities              | Explained action differences; correctly reported missing family ability text |
| Great Western Trail | Turn phases, cattle value, delivery, edition consistency                                     | Explained the rules and explicitly identified mixed editions                 |

Clans of Caledonia was additionally checked in the existing Chrome replay's Coach panel. Its
answer described both clans and cited manual pages 11-12 and the publisher FAQ. Chrome replay
checks also confirmed Luthier identity and automatic Great Western Trail rule indexing.

## Limits and Reproduction

Finding a main rulebook is not proof of complete coverage. The Luthier manual's extracted text
does not include the full Broadwood and Guadagnini abilities. The Great Western Trail bundle
contains different editions, and this audit does not establish the replay's edition. Parks was
tested explicitly as second edition. Image-only documents, unavailable downloads, expansion
rules, or details printed only on components can still leave gaps. Another language is useful
fallback evidence, but its interpretation must remain tied to the cited source.

For another cold-cache check, create a fresh `RuleStore(":memory:")`, construct
`RuleDiscoveryService` without `sourcesForGame`, and call `discover` with only a BGA game slug and
locale. Inspect indexed sources and extracted text, then ask concrete rule questions through
CoachService using that exact bundle. Browser checks should separately verify the table identity
and that an initial observation starts discovery without a manual refresh.

Raw local audit files remain under the ignored `tmp/history-rule-audit/` directory. They contain
third-party rule text and are intentionally not committed. Player identifiers and history are
not needed to reproduce the discovery test.
