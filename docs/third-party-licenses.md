# Third-party License Review

The dependency lockfile was reviewed on 2026-09-06 with `pnpm licenses list --json`.

License families present in the complete development and production graph:

| License      | Packages | Notes                                                                            |
| ------------ | -------: | -------------------------------------------------------------------------------- |
| MIT          |      203 | Includes Fastify, React, Vite, Zod, Cheerio, UnPDF, and most tooling.            |
| ISC          |       18 | Permissive. Includes Lucide package dependencies.                                |
| BSD-2-Clause |        8 | Permissive DOM parsing dependencies.                                             |
| BSD-3-Clause |        5 | Permissive runtime/build dependencies.                                           |
| Apache-2.0   |        5 | Permissive with notice/patent terms; includes TypeScript and transitive tooling. |
| 0BSD         |        1 | Permissive.                                                                      |
| CC-BY-4.0    |        1 | `caniuse-lite`, transitive browser-compatibility data used by build tooling.     |

No reviewed dependency requires changing BGA AI Coach source code from MIT. Distributed dependency
packages retain their own license files and attribution terms. Regenerate this review when the
lockfile changes, especially before publishing bundled third-party assets.

The userscript includes Lucide 1.41.0 icons. Its build embeds Lucide's complete ISC notice and the
MIT notice for Feather-derived icons immediately after the userscript metadata.

Public BGA protocol research references are reviewed separately in
[`bga-protocol-notes.md`](bga-protocol-notes.md). Public visibility alone is not treated as reuse
permission.
