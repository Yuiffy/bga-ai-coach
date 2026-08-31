import { createHash } from "node:crypto";

import type {
  GameIdentity,
  RulesSource,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";
import {
  parseRulesHtml,
  parseRulesText,
  type RuleStore,
} from "@bga-ai-coach/rag";

export interface DiscoveryResult {
  gameSlug: string;
  status: "cached" | "indexed" | "not-found" | "error";
  source?: RulesSource;
  chunkCount: number;
  message?: string;
}

interface DiscoveryCandidate {
  url: string;
  type: RulesSource["type"];
  title?: string;
}

export class RuleDiscoveryService {
  readonly #store: RuleStore;
  readonly #fetch: typeof fetch;
  readonly #inFlight = new Map<string, Promise<DiscoveryResult>>();

  constructor(store: RuleStore, fetchImplementation: typeof fetch = fetch) {
    this.#store = store;
    this.#fetch = fetchImplementation;
  }

  discover(
    identity: GameIdentity,
    visiblePage?: VisiblePageSnapshot,
  ): Promise<DiscoveryResult> {
    const cached = this.#store.status(identity.gameSlug);
    if (cached.chunkCount > 0) {
      return Promise.resolve({
        gameSlug: identity.gameSlug,
        status: "cached",
        source: this.#store.listSources(identity.gameSlug)[0],
        chunkCount: cached.chunkCount,
      });
    }

    const existing = this.#inFlight.get(identity.gameSlug);
    if (existing) return existing;
    const promise = this.#discover(identity, visiblePage).finally(() => {
      this.#inFlight.delete(identity.gameSlug);
    });
    this.#inFlight.set(identity.gameSlug, promise);
    return promise;
  }

  indexManualSource(input: {
    gameSlug: string;
    title: string;
    content: string;
    format?: "html" | "text";
    language?: string;
    url?: string;
  }): DiscoveryResult {
    const source: RulesSource = {
      id: `manual:${input.gameSlug}:${shortHash(`${input.title}\u0000${input.content}`)}`,
      gameSlug: input.gameSlug,
      type: "manual",
      title: input.title,
      ...(input.language ? { language: input.language } : {}),
      ...(input.url ? { url: input.url } : {}),
    };
    const chunks =
      input.format === "html"
        ? parseRulesHtml(source, input.content)
        : parseRulesText(source, input.content);
    this.#store.indexSource(source, chunks);
    return {
      gameSlug: input.gameSlug,
      status: chunks.length ? "indexed" : "error",
      source,
      chunkCount: chunks.length,
      ...(!chunks.length
        ? { message: "The source did not contain enough rule text to index." }
        : {}),
    };
  }

  async #discover(
    identity: GameIdentity,
    visiblePage?: VisiblePageSnapshot,
  ): Promise<DiscoveryResult> {
    const candidates = buildCandidates(identity, visiblePage);
    const errors: string[] = [];

    for (const candidate of candidates) {
      try {
        const html = await this.#fetchCandidate(candidate.url);
        if (!looksLikeRules(html)) continue;
        const source: RulesSource = {
          id: `auto:${identity.gameSlug}:${shortHash(candidate.url)}`,
          gameSlug: identity.gameSlug,
          type: candidate.type,
          url: candidate.url,
          title:
            candidate.title ??
            identity.displayName ??
            `${identity.gameSlug} rules`,
          ...(identity.locale ? { language: identity.locale } : {}),
        };
        const chunks = parseRulesHtml(source, html, { minCharacters: 80 });
        if (!chunks.length) continue;
        this.#store.indexSource(source, chunks);
        return {
          gameSlug: identity.gameSlug,
          status: "indexed",
          source,
          chunkCount: chunks.length,
        };
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }

    return {
      gameSlug: identity.gameSlug,
      status: "not-found",
      chunkCount: 0,
      message: errors.length
        ? "No rule source found. Candidate pages were unavailable or did not contain verifiable rule text."
        : "No rule source found.",
    };
  }

  async #fetchCandidate(url: string): Promise<string> {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !isBgaHost(parsed.hostname)) {
      throw new Error(
        "Automatic discovery only fetches HTTPS Board Game Arena hosts.",
      );
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await this.#fetch(parsed, {
        headers: {
          accept: "text/html,application/xhtml+xml",
          "user-agent": "BGA-AI-Coach/0.1 rules-discovery",
        },
        redirect: "follow",
        signal: controller.signal,
      });
      if (!response.ok)
        throw new Error(`Rules candidate returned HTTP ${response.status}.`);
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("html") && !contentType.includes("text")) {
        throw new Error(
          `Rules candidate returned unsupported content type ${contentType}.`,
        );
      }
      return (await response.text()).slice(0, 3_000_000);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function buildCandidates(
  identity: GameIdentity,
  visiblePage?: VisiblePageSnapshot,
): DiscoveryCandidate[] {
  const visible = (visiblePage?.ruleLinks ?? [])
    .filter((link) => {
      try {
        const url = new URL(link.url);
        return url.protocol === "https:" && isBgaHost(url.hostname);
      } catch {
        return false;
      }
    })
    .map((link) => ({
      url: link.url,
      type: "bga-gamehelp" as const,
      title: link.title,
    }));
  const slug = encodeURIComponent(identity.gameSlug);
  return dedupeCandidates([
    ...visible,
    {
      url: `https://boardgamearena.com/gamepanel?game=${slug}`,
      type: "bga-gamehelp",
      title: identity.displayName,
    },
    {
      url: `https://en.doc.boardgamearena.com/Gamehelp${slug}`,
      type: "bga-wiki",
      title: identity.displayName,
    },
  ]);
}

function dedupeCandidates(
  candidates: DiscoveryCandidate[],
): DiscoveryCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.url)) return false;
    seen.add(candidate.url);
    return true;
  });
}

function looksLikeRules(html: string): boolean {
  const text = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
  if (text.length < 700) return false;
  return /\b(rules?|setup|gameplay|turn|round|actions?)\b|规则|玩法|回合/u.test(
    text,
  );
}

function isBgaHost(hostname: string): boolean {
  const normalized = hostname.toLocaleLowerCase();
  return (
    normalized === "boardgamearena.com" ||
    normalized.endsWith(".boardgamearena.com")
  );
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}
