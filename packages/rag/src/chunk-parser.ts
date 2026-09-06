import { createHash } from "node:crypto";

import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";

import type { RuleChunk, RulesSource } from "@bga-ai-coach/protocol";

const CONTENT_TAGS = new Set([
  "p",
  "li",
  "dt",
  "dd",
  "pre",
  "blockquote",
  "table",
]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const REMOVE_SELECTORS = [
  "script",
  "style",
  "noscript",
  "nav",
  "header",
  "footer",
  "aside",
  "form",
  ".navbox",
  ".mw-editsection",
  ".toc",
  ".menu",
  ".sidebar",
  '[aria-hidden="true"]',
];

export interface ChunkRulesOptions {
  maxCharacters?: number;
  minCharacters?: number;
}

interface Segment {
  headingPath: string[];
  text: string;
}

export function parseRulesHtml(
  source: RulesSource,
  html: string,
  options: ChunkRulesOptions = {},
): RuleChunk[] {
  const $ = cheerio.load(html);
  $(REMOVE_SELECTORS.join(",")).remove();

  const root = selectContentRoot($);
  const fallbackTitle =
    normalizeText($("title").first().text()) || source.title || source.gameSlug;
  const segments = collectSegments($, root.get(0));
  return buildChunks(source, segments, fallbackTitle, options);
}

export function parseRulesText(
  source: RulesSource,
  text: string,
  options: ChunkRulesOptions = {},
): RuleChunk[] {
  const headingPath: string[] = [];
  const segments: Segment[] = [];
  let paragraph: string[] = [];

  const flush = (): void => {
    const value = normalizeText(paragraph.join(" "));
    if (value) segments.push({ headingPath: [...headingPath], text: value });
    paragraph = [];
  };

  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (heading) {
      flush();
      const level = heading[1]?.length ?? 1;
      headingPath.splice(level - 1);
      headingPath[level - 1] = normalizeText(heading[2] ?? "");
      continue;
    }
    if (!line.trim()) flush();
    else paragraph.push(line.trim());
  }
  flush();

  return buildChunks(
    source,
    segments,
    source.title ?? source.gameSlug,
    options,
  );
}

function selectContentRoot($: cheerio.CheerioAPI): cheerio.Cheerio<AnyNode> {
  const selectors = [
    ".mw-parser-output",
    "article",
    "main",
    "#main-content",
    "#content",
    "body",
  ];
  for (const selector of selectors) {
    const candidates = $(selector);
    if (candidates.length) {
      const best = candidates
        .toArray()
        .sort(
          (a, b) =>
            normalizeText($(b).text()).length -
            normalizeText($(a).text()).length,
        )[0];
      if (best) return $(best);
    }
  }
  return $.root();
}

function collectSegments($: cheerio.CheerioAPI, root?: AnyNode): Segment[] {
  if (!root) return [];
  const headingPath: string[] = [];
  const segments: Segment[] = [];

  $(root)
    .find("h1,h2,h3,h4,h5,h6,p,li,dt,dd,pre,blockquote,table")
    .each((_, node) => {
      if (node.type !== "tag") return;
      const element = node as Element;
      const tag = element.tagName.toLowerCase();

      if (HEADING_TAGS.has(tag)) {
        const level = Number(tag.slice(1));
        const value = normalizeText($(element).text());
        if (!value) return;
        headingPath.splice(level - 1);
        headingPath[level - 1] = value;
        return;
      }

      if (!CONTENT_TAGS.has(tag) || hasSelectedContentParent(element)) return;
      const value =
        tag === "table"
          ? tableToText($, element)
          : normalizeText($(element).text());
      if (value.length >= 2)
        segments.push({
          headingPath: [...headingPath].filter(Boolean),
          text: value,
        });
    });

  return segments;
}

function hasSelectedContentParent(element: Element): boolean {
  let parent = element.parent;
  while (parent && parent.type === "tag") {
    const tagName = (parent as Element).tagName.toLowerCase();
    if (CONTENT_TAGS.has(tagName)) return true;
    if (HEADING_TAGS.has(tagName)) return false;
    parent = parent.parent;
  }
  return false;
}

function tableToText($: cheerio.CheerioAPI, table: Element): string {
  return $(table)
    .find("tr")
    .toArray()
    .map((row) =>
      $(row)
        .find("th,td")
        .toArray()
        .map((cell) => normalizeText($(cell).text()))
        .filter(Boolean)
        .join(" | "),
    )
    .filter(Boolean)
    .join("\n");
}

function buildChunks(
  source: RulesSource,
  segments: Segment[],
  fallbackTitle: string,
  options: ChunkRulesOptions,
): RuleChunk[] {
  const maxCharacters = options.maxCharacters ?? 1_800;
  const minCharacters = options.minCharacters ?? 40;
  const grouped: Segment[] = [];

  for (const segment of segments) {
    const previous = grouped.at(-1);
    const sameHeading =
      previous &&
      previous.headingPath.join("\u0000") ===
        segment.headingPath.join("\u0000");
    if (
      sameHeading &&
      previous.text.length + segment.text.length + 2 <= maxCharacters
    ) {
      previous.text += `\n\n${segment.text}`;
      continue;
    }

    for (const textPart of splitLongText(segment.text, maxCharacters)) {
      grouped.push({ headingPath: segment.headingPath, text: textPart });
    }
  }

  return grouped
    .filter((segment) => segment.text.length >= minCharacters)
    .map((segment, index) => {
      const title = segment.headingPath.at(-1) ?? source.title ?? fallbackTitle;
      return {
        id: stableChunkId(source.id, index, segment.text),
        gameSlug: source.gameSlug,
        sourceId: source.id,
        title,
        headingPath: segment.headingPath,
        text: segment.text,
        ...(source.url ? { sourceUrl: source.url } : {}),
      };
    });
}

function splitLongText(value: string, maxCharacters: number): string[] {
  if (value.length <= maxCharacters) return [value];
  const sentences = value.split(/(?<=[.!?。！？])\s+/u);
  const parts: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (sentence.length > maxCharacters) {
      if (current) parts.push(current);
      for (let index = 0; index < sentence.length; index += maxCharacters) {
        parts.push(sentence.slice(index, index + maxCharacters));
      }
      current = "";
      continue;
    }
    if (current.length + sentence.length + 1 > maxCharacters) {
      parts.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function stableChunkId(sourceId: string, index: number, text: string): string {
  const digest = createHash("sha256")
    .update(`${sourceId}\u0000${index}\u0000${text}`)
    .digest("hex")
    .slice(0, 16);
  return `${sourceId}:${digest}`;
}

function normalizeText(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
