import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  CoachCitation,
  CoachMode,
  CoachNarration,
  CoachRuleBundle,
  GameIdentity,
} from "@bga-ai-coach/protocol";

interface ConversationRow {
  id: string;
  platform: "bga";
  game_slug: string;
  display_name: string | null;
  table_id: string | null;
  player_id: string | null;
  locale: string | null;
  rule_bundle_version: string;
  rule_source_count: number;
  rule_chunk_count: number;
  rule_character_count: number;
  created_at: number;
  updated_at: number;
}

interface TurnRow {
  narration_json: string | null;
  id: string;
  mode: CoachMode;
  question: string;
  user_prompt: string;
  answer: string;
  citations_json: string;
  created_at: number;
}

export interface StoredCoachTurn {
  narration?: CoachNarration;
  id: string;
  mode: CoachMode;
  question: string;
  userPrompt: string;
  answer: string;
  citations: CoachCitation[];
  createdAt: number;
}

export interface StoredCoachConversation {
  id: string;
  identity: GameIdentity;
  ruleBundle: CoachRuleBundle;
  turns: StoredCoachTurn[];
  createdAt: number;
  updatedAt: number;
}

export class CoachConversationStore {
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

  create(input: {
    id: string;
    identity: GameIdentity;
    ruleBundle: CoachRuleBundle;
    createdAt: number;
  }): StoredCoachConversation {
    this.#database
      .prepare(
        `INSERT INTO coach_conversations (
          id, platform, game_slug, display_name, table_id, player_id, locale,
          rule_bundle_version, rule_source_count, rule_chunk_count,
          rule_character_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.identity.platform,
        input.identity.gameSlug,
        input.identity.displayName ?? null,
        input.identity.tableId ?? null,
        input.identity.playerId ?? null,
        input.identity.locale ?? null,
        input.ruleBundle.version,
        input.ruleBundle.sourceCount,
        input.ruleBundle.chunkCount,
        input.ruleBundle.characterCount,
        input.createdAt,
        input.createdAt,
      );
    return this.get(input.id)!;
  }

  get(id: string): StoredCoachConversation | undefined {
    const row = this.#database
      .prepare(
        `SELECT id, platform, game_slug, display_name, table_id, player_id,
                locale, rule_bundle_version, rule_source_count,
                rule_chunk_count, rule_character_count, created_at, updated_at
           FROM coach_conversations
          WHERE id = ?`,
      )
      .get(id) as ConversationRow | undefined;
    if (!row) return undefined;
    const turns = this.#database
      .prepare(
        `SELECT id, mode, question, user_prompt, answer, citations_json, narration_json, created_at
           FROM coach_turns
          WHERE conversation_id = ?
          ORDER BY sequence ASC`,
      )
      .all(id) as unknown as TurnRow[];
    return {
      id: row.id,
      identity: {
        platform: row.platform,
        gameSlug: row.game_slug,
        ...(row.display_name ? { displayName: row.display_name } : {}),
        ...(row.table_id ? { tableId: row.table_id } : {}),
        ...(row.player_id ? { playerId: row.player_id } : {}),
        ...(row.locale ? { locale: row.locale } : {}),
      },
      ruleBundle: {
        version: row.rule_bundle_version,
        sourceCount: row.rule_source_count,
        chunkCount: row.rule_chunk_count,
        characterCount: row.rule_character_count,
      },
      turns: turns.map((turn) => ({
        id: turn.id,
        mode: turn.mode,
        question: turn.question,
        userPrompt: turn.user_prompt,
        answer: turn.answer,
        citations: parseCitations(turn.citations_json),
        ...(turn.narration_json
          ? { narration: JSON.parse(turn.narration_json) as CoachNarration }
          : {}),
        createdAt: turn.created_at,
      })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  appendTurn(
    conversationId: string,
    turn: StoredCoachTurn,
  ): StoredCoachConversation {
    this.#database.exec("BEGIN IMMEDIATE;");
    try {
      const next = this.#database
        .prepare(
          `SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
             FROM coach_turns
            WHERE conversation_id = ?`,
        )
        .get(conversationId) as { sequence: number };
      this.#database
        .prepare(
          `INSERT INTO coach_turns (
            id, conversation_id, sequence, mode, question, user_prompt,
            answer, citations_json, created_at, narration_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          turn.id,
          conversationId,
          next.sequence,
          turn.mode,
          turn.question,
          turn.userPrompt,
          turn.answer,
          JSON.stringify(turn.citations),
          turn.createdAt,
          turn.narration ? JSON.stringify(turn.narration) : null,
        );
      this.#database
        .prepare("UPDATE coach_conversations SET updated_at = ? WHERE id = ?")
        .run(turn.createdAt, conversationId);
      this.#database.exec("COMMIT;");
    } catch (error) {
      this.#database.exec("ROLLBACK;");
      throw error;
    }
    return this.get(conversationId)!;
  }

  updateRuleBundle(
    id: string,
    bundle: CoachRuleBundle,
  ): StoredCoachConversation {
    this.#database
      .prepare(
        `UPDATE coach_conversations SET rule_bundle_version = ?,
      rule_source_count = ?, rule_chunk_count = ?, rule_character_count = ? WHERE id = ?`,
      )
      .run(
        bundle.version,
        bundle.sourceCount,
        bundle.chunkCount,
        bundle.characterCount,
        id,
      );
    return this.get(id)!;
  }

  #migrate(): void {
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS coach_conversations (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        game_slug TEXT NOT NULL,
        display_name TEXT,
        table_id TEXT,
        player_id TEXT,
        locale TEXT,
        rule_bundle_version TEXT NOT NULL,
        rule_source_count INTEGER NOT NULL,
        rule_chunk_count INTEGER NOT NULL,
        rule_character_count INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS coach_turns (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES coach_conversations(id) ON DELETE CASCADE,
        sequence INTEGER NOT NULL,
        mode TEXT NOT NULL,
        question TEXT NOT NULL,
        user_prompt TEXT NOT NULL,
        answer TEXT NOT NULL,
        citations_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(conversation_id, sequence)
      );

      CREATE INDEX IF NOT EXISTS coach_conversations_scope_updated
        ON coach_conversations(game_slug, table_id, updated_at DESC);
    `);
    const columns = this.#database
      .prepare("PRAGMA table_info(coach_turns)")
      .all() as { name: string }[];
    if (!columns.some((column) => column.name === "narration_json"))
      this.#database.exec(
        "ALTER TABLE coach_turns ADD COLUMN narration_json TEXT;",
      );
  }
}

function parseCitations(value: string): CoachCitation[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as CoachCitation[]) : [];
  } catch {
    return [];
  }
}
