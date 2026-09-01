import type { RuleChunk, RulesSource } from "@bga-ai-coach/protocol";
import { extractText, getDocumentProxy } from "unpdf";

import { parseRulesText, type ChunkRulesOptions } from "./chunk-parser.js";

export interface ParseRulesPdfOptions extends ChunkRulesOptions {
  maxPages?: number;
}

export async function parseRulesPdf(
  source: RulesSource,
  data: Uint8Array,
  options: ParseRulesPdfOptions = {},
): Promise<RuleChunk[]> {
  const pdf = await getDocumentProxy(data, {
    maxImageSize: 16_777_216,
    stopAtErrors: true,
    useSystemFonts: true,
  });
  try {
    const maxPages = options.maxPages ?? 200;
    if (pdf.numPages > maxPages) {
      throw new Error(
        `Rulebook has ${pdf.numPages} pages; the automatic limit is ${maxPages}.`,
      );
    }

    const extracted = await extractText(pdf, { mergePages: false });
    const documentTitle = sanitizeHeading(source.title ?? source.gameSlug);
    const markdown = [
      `# ${documentTitle}`,
      ...extracted.text.map(
        (page, index) => `## Page ${index + 1}\n\n${page.trim()}`,
      ),
    ].join("\n\n");
    return parseRulesText(source, markdown, {
      maxCharacters: options.maxCharacters,
      minCharacters: options.minCharacters ?? 80,
    });
  } finally {
    const loadingTask = (
      pdf as unknown as {
        loadingTask?: { destroy(): Promise<void> };
      }
    ).loadingTask;
    await loadingTask?.destroy();
  }
}

function sanitizeHeading(value: string): string {
  return value
    .replace(/[\r\n#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
