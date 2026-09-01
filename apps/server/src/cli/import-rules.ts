import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import type { RulesSource } from "@bga-ai-coach/protocol";
import { parseRulesPdf, RuleStore } from "@bga-ai-coach/rag";

import { loadServerConfig } from "../config.js";

interface ImportRulesArguments {
  gameSlug: string;
  file: string;
  title?: string;
  language?: string;
  sourceUrl?: string;
}

async function main(): Promise<void> {
  const input = parseArguments(process.argv.slice(2));
  const config = loadServerConfig();
  const filePath = resolve(config.projectRoot, input.file);
  const bytes = new Uint8Array(await readFile(filePath));
  if (bytes.byteLength > 32 * 1024 * 1024)
    throw new Error("Rulebook exceeds the 32 MB local import limit.");

  const sourceKey = input.sourceUrl ?? filePath;
  const source: RulesSource = {
    id: `local:${input.gameSlug}:${shortHash(sourceKey)}`,
    gameSlug: input.gameSlug,
    type: "official-pdf",
    title: input.title ?? basename(filePath, ".pdf"),
    ...(input.language ? { language: input.language } : {}),
    ...(input.sourceUrl ? { url: input.sourceUrl } : {}),
  };
  const chunks = await parseRulesPdf(source, bytes, {
    minCharacters: 80,
    maxPages: 200,
  });
  if (!chunks.length)
    throw new Error("The PDF did not contain enough extractable rule text.");

  const store = new RuleStore(config.databasePath);
  try {
    store.indexSource(source, chunks);
    const status = store.status(input.gameSlug);
    console.log(
      JSON.stringify(
        {
          imported: true,
          file: filePath,
          source,
          importedChunks: chunks.length,
          totalChunks: status.chunkCount,
        },
        null,
        2,
      ),
    );
  } finally {
    store.close();
  }
}

function parseArguments(values: string[]): ImportRulesArguments {
  const parsed = new Map<string, string>();
  for (let index = 0; index < values.length; index += 2) {
    const key = values[index];
    const value = values[index + 1];
    if (!key?.startsWith("--") || !value || value.startsWith("--"))
      throw new Error(usage());
    parsed.set(key.slice(2), value);
  }

  const gameSlug = parsed.get("game");
  const file = parsed.get("file");
  if (!gameSlug || !/^[a-z0-9][a-z0-9-]*$/.test(gameSlug) || !file)
    throw new Error(usage());
  const sourceUrl = parsed.get("source-url");
  if (sourceUrl) {
    const url = new URL(sourceUrl);
    if (url.protocol !== "https:")
      throw new Error("--source-url must use HTTPS.");
  }

  return {
    gameSlug,
    file,
    ...(parsed.get("title") ? { title: parsed.get("title")! } : {}),
    ...(parsed.get("language") ? { language: parsed.get("language")! } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
  };
}

function usage(): string {
  return [
    "Usage: pnpm --filter @bga-ai-coach/server rules:import --",
    "  --game <slug> --file <rulebook.pdf>",
    "  [--title <title>] [--language <code>] [--source-url <https-url>]",
  ].join(" ");
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
