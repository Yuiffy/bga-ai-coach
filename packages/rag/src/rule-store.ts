import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { RuleChunk, RulesSource } from "@bga-ai-coach/protocol";

interface SourceRow {
  id: string;
  game_slug: string;
  type: RulesSource["type"];
  url: string | null;
  title: string | null;
  language: string | null;
}

interface ChunkRow {
  id: string;
  game_slug: string;
  source_id: string;
  title: string;
  heading_path: string;
  text: string;
  source_url: string | null;
  rank: number;
}

export interface RulesStatus {
  gameSlug: string;
  sourceCount: number;
  chunkCount: number;
  status: "ready" | "missing";
}

export class RuleStore {
  readonly #database: DatabaseSync;

  constructor(filename: string) {
    if (filename !== ":memory:")
      mkdirSync(dirname(filename), { recursive: true });
    this.#database = new DatabaseSync(filename);
    this.#database.exec("PRAGMA foreign_keys = ON;");
    this.#database.exec("PRAGMA journal_mode = WAL;");
    this.#migrate();
  }

  close(): void {
    this.#database.close();
  }

  indexSource(source: RulesSource, chunks: RuleChunk[]): void {
    this.#database.exec("BEGIN IMMEDIATE;");
    try {
      this.#database
        .prepare(
          `INSERT INTO rule_sources (id, game_slug, type, url, title, language, indexed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             game_slug = excluded.game_slug,
             type = excluded.type,
             url = excluded.url,
             title = excluded.title,
             language = excluded.language,
             indexed_at = excluded.indexed_at`,
        )
        .run(
          source.id,
          source.gameSlug,
          source.type,
          source.url ?? null,
          source.title ?? null,
          source.language ?? null,
          Date.now(),
        );

      this.#database
        .prepare("DELETE FROM rule_chunks_fts WHERE source_id = ?")
        .run(source.id);

      const insert = this.#database.prepare(
        `INSERT INTO rule_chunks_fts
          (id, game_slug, source_id, title, heading_path, text, source_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const chunk of chunks) {
        insert.run(
          chunk.id,
          chunk.gameSlug,
          chunk.sourceId,
          chunk.title,
          JSON.stringify(chunk.headingPath),
          chunk.text,
          chunk.sourceUrl ?? null,
        );
      }
      this.#database.exec("COMMIT;");
    } catch (error) {
      this.#database.exec("ROLLBACK;");
      throw error;
    }
  }

  searchRules(gameSlug: string, query: string, topK = 6): RuleChunk[] {
    const ftsQuery = toFtsQuery(query);
    if (!ftsQuery) return [];
    const rows = this.#database
      .prepare(
        `SELECT id, game_slug, source_id, title, heading_path, text, source_url,
                bm25(rule_chunks_fts) AS rank
           FROM rule_chunks_fts
          WHERE rule_chunks_fts MATCH ? AND game_slug = ?
          ORDER BY rank ASC
          LIMIT ?`,
      )
      .all(
        ftsQuery,
        gameSlug,
        Math.max(1, Math.min(topK, 20)),
      ) as unknown as ChunkRow[];

    return rows.map((row) => ({
      id: row.id,
      gameSlug: row.game_slug,
      sourceId: row.source_id,
      title: row.title,
      headingPath: parseHeadingPath(row.heading_path),
      text: row.text,
      ...(row.source_url ? { sourceUrl: row.source_url } : {}),
      rank: row.rank,
    }));
  }

  listSources(gameSlug: string): RulesSource[] {
    const rows = this.#database
      .prepare(
        `SELECT id, game_slug, type, url, title, language
           FROM rule_sources
          WHERE game_slug = ?
          ORDER BY indexed_at DESC`,
      )
      .all(gameSlug) as unknown as SourceRow[];
    return rows.map((row) => ({
      id: row.id,
      gameSlug: row.game_slug,
      type: row.type,
      ...(row.url ? { url: row.url } : {}),
      ...(row.title ? { title: row.title } : {}),
      ...(row.language ? { language: row.language } : {}),
    }));
  }

  status(gameSlug: string): RulesStatus {
    const source = this.#database
      .prepare("SELECT COUNT(*) AS count FROM rule_sources WHERE game_slug = ?")
      .get(gameSlug) as { count: number };
    const chunks = this.#database
      .prepare(
        "SELECT COUNT(*) AS count FROM rule_chunks_fts WHERE game_slug = ?",
      )
      .get(gameSlug) as { count: number };
    return {
      gameSlug,
      sourceCount: source.count,
      chunkCount: chunks.count,
      status: chunks.count > 0 ? "ready" : "missing",
    };
  }

  #migrate(): void {
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS rule_sources (
        id TEXT PRIMARY KEY,
        game_slug TEXT NOT NULL,
        type TEXT NOT NULL,
        url TEXT,
        title TEXT,
        language TEXT,
        indexed_at INTEGER NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS rule_chunks_fts USING fts5(
        id UNINDEXED,
        game_slug UNINDEXED,
        source_id UNINDEXED,
        title,
        heading_path,
        text,
        source_url UNINDEXED,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
  }
}

function toFtsQuery(query: string): string {
  const tokens = query
    .normalize("NFKC")
    .toLocaleLowerCase()
    .match(/[\p{L}\p{N}]{2,}/gu)
    ?.slice(0, 12);
  return (
    tokens?.map((token) => `"${token.replaceAll('"', '""')}"`).join(" OR ") ??
    ""
  );
}

function parseHeadingPath(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) &&
      parsed.every((item) => typeof item === "string")
      ? parsed
      : [];
  } catch {
    return [];
  }
}
