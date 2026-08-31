import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { PublicLLMSettings } from "@bga-ai-coach/protocol";

export interface PrivateLLMSettings {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface UpdateLLMSettings {
  baseUrl: string;
  model: string;
  apiKey?: string;
  clearApiKey?: boolean;
}

const DEFAULT_SETTINGS: PrivateLLMSettings = {
  baseUrl: "",
  model: "",
  apiKey: "",
};

export class SettingsStore {
  readonly #database: DatabaseSync;

  constructor(filename: string) {
    mkdirSync(dirname(filename), { recursive: true });
    this.#database = new DatabaseSync(filename);
    this.#database.exec("PRAGMA journal_mode = WAL;");
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  close(): void {
    this.#database.close();
  }

  getPrivate(): PrivateLLMSettings {
    const rows = this.#database
      .prepare("SELECT key, value FROM settings WHERE key LIKE 'llm.%'")
      .all() as unknown as Array<{ key: string; value: string }>;
    const values = new Map(rows.map((row) => [row.key, row.value]));
    return {
      baseUrl: values.get("llm.baseUrl") ?? DEFAULT_SETTINGS.baseUrl,
      model: values.get("llm.model") ?? DEFAULT_SETTINGS.model,
      apiKey: values.get("llm.apiKey") ?? DEFAULT_SETTINGS.apiKey,
    };
  }

  getPublic(): PublicLLMSettings {
    const settings = this.getPrivate();
    return {
      baseUrl: settings.baseUrl,
      model: settings.model,
      hasApiKey: settings.apiKey.length > 0,
    };
  }

  update(value: UpdateLLMSettings): PublicLLMSettings {
    const existing = this.getPrivate();
    const apiKey = value.clearApiKey ? "" : (value.apiKey ?? existing.apiKey);
    const next: PrivateLLMSettings = {
      baseUrl: value.baseUrl.trim().replace(/\/$/, ""),
      model: value.model.trim(),
      apiKey: apiKey.trim(),
    };
    const write = this.#database.prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    const now = Date.now();
    this.#database.exec("BEGIN IMMEDIATE;");
    try {
      write.run("llm.baseUrl", next.baseUrl, now);
      write.run("llm.model", next.model, now);
      write.run("llm.apiKey", next.apiKey, now);
      this.#database.exec("COMMIT;");
    } catch (error) {
      this.#database.exec("ROLLBACK;");
      throw error;
    }
    return this.getPublic();
  }
}
