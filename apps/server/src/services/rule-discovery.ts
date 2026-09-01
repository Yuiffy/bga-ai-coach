import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

import type {
  GameIdentity,
  RuleChunk,
  RulesSource,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";
import {
  extractRuleLinksFromHtml,
  normalizeRuleUrl,
  parseRulesHtml,
  parseRulesPdf,
  parseRulesText,
  type RuleStore,
} from "@bga-ai-coach/rag";

const HTML_LIMIT = 3_000_000;
const PDF_LIMIT = 32 * 1024 * 1024;
const MAX_CANDIDATES = 40;
const MAX_LINK_DEPTH = 2;
const REDIRECT_LIMIT = 5;
const RETRY_COOLDOWN_MS = 5 * 60_000;
const NON_PUBLIC_IPS = createNonPublicIpBlockList();

export interface DiscoveryResult {
  gameSlug: string;
  status: "cached" | "indexed" | "not-found" | "error";
  source?: RulesSource;
  chunkCount: number;
  message?: string;
}

export interface RuleDiscoveryOptions {
  fetchImplementation?: typeof fetch;
  resolveHostname?: (hostname: string) => Promise<string[]>;
  sourcesForGame?: (gameSlug: string) => readonly RulesSource[];
}

interface DiscoveryCandidate {
  url: string;
  type: RulesSource["type"];
  depth: number;
  id?: string;
  title?: string;
  language?: string;
  sourceUrl?: string;
}

interface FetchedHtml {
  kind: "html";
  finalUrl: string;
  text: string;
}

interface FetchedPdf {
  kind: "pdf";
  finalUrl: string;
  bytes: Uint8Array;
}

type FetchedDocument = FetchedHtml | FetchedPdf;

export class RuleDiscoveryService {
  readonly #store: RuleStore;
  readonly #fetch: typeof fetch;
  readonly #resolveHostname: (hostname: string) => Promise<string[]>;
  readonly #sourcesForGame: (gameSlug: string) => readonly RulesSource[];
  readonly #inFlight = new Map<string, Promise<DiscoveryResult>>();
  readonly #attemptedAt = new Map<string, number>();

  constructor(store: RuleStore, options: RuleDiscoveryOptions = {}) {
    this.#store = store;
    this.#fetch = options.fetchImplementation ?? fetch;
    this.#resolveHostname = options.resolveHostname ?? resolvePublicAddresses;
    this.#sourcesForGame = options.sourcesForGame ?? (() => []);
  }

  discover(
    identity: GameIdentity,
    visiblePage?: VisiblePageSnapshot,
    options: { force?: boolean } = {},
  ): Promise<DiscoveryResult> {
    const existing = this.#inFlight.get(identity.gameSlug);
    if (existing) return existing;
    const promise = this.#discover(
      identity,
      visiblePage,
      options.force === true,
    ).finally(() => {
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
      chunkCount: this.#store.status(input.gameSlug).chunkCount,
      ...(!chunks.length
        ? { message: "The source did not contain enough rule text to index." }
        : {}),
    };
  }

  async #discover(
    identity: GameIdentity,
    visiblePage: VisiblePageSnapshot | undefined,
    force: boolean,
  ): Promise<DiscoveryResult> {
    const completeSource = this.#store
      .listSources(identity.gameSlug)
      .find((source) => source.type === "official-pdf");
    if (!force && completeSource) {
      return {
        gameSlug: identity.gameSlug,
        status: "cached",
        source: completeSource,
        chunkCount: this.#store.status(identity.gameSlug).chunkCount,
      };
    }

    const queue = buildCandidates(
      identity,
      visiblePage,
      this.#sourcesForGame(identity.gameSlug),
    );
    const seen = new Set<string>();
    const errors: string[] = [];
    const indexedSources: RulesSource[] = [];

    while (queue.length && seen.size < MAX_CANDIDATES) {
      const candidate = queue.shift()!;
      const normalizedUrl = normalizeRuleUrl(candidate.url);
      if (!normalizedUrl) continue;
      candidate.url = normalizedUrl;
      const candidateKey = canonicalCandidateKey(normalizedUrl);
      if (seen.has(candidateKey)) continue;
      seen.add(candidateKey);
      if (!force && !this.#canAttempt(candidateKey)) continue;
      this.#attemptedAt.set(candidateKey, Date.now());

      try {
        const document = await this.#fetchCandidate(candidate.url);
        if (document.kind === "html" && candidate.depth < MAX_LINK_DEPTH) {
          for (const link of extractRuleLinksFromHtml(
            document.text,
            document.finalUrl,
          )) {
            queue.push(candidateFromDiscoveredLink(link, candidate));
          }
        }

        const source = buildSource(identity, candidate, document.kind);
        const parsedChunks = await parseFetchedDocument(source, document);
        if (!parsedChunks.length) continue;

        const otherSourceText = new Set(
          this.#store
            .listChunks(identity.gameSlug)
            .filter((chunk) => chunk.sourceId !== source.id)
            .map((chunk) => normalizeForComparison(chunk.text)),
        );
        const novelChunks = parsedChunks.filter(
          (chunk) => !otherSourceText.has(normalizeForComparison(chunk.text)),
        );
        if (!novelChunks.length) continue;

        this.#store.indexSource(source, novelChunks);
        indexedSources.push(source);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }

    const status = this.#store.status(identity.gameSlug);
    const bestSource =
      indexedSources.find((source) => source.type === "official-pdf") ??
      indexedSources[0];
    if (indexedSources.length) {
      return {
        gameSlug: identity.gameSlug,
        status: "indexed",
        ...(bestSource ? { source: bestSource } : {}),
        chunkCount: status.chunkCount,
        ...(errors.length
          ? {
              message: `Indexed ${indexedSources.length} rule source${indexedSources.length === 1 ? "" : "s"}; ${errors.length} additional candidate${errors.length === 1 ? " was" : "s were"} unavailable.`,
            }
          : {}),
      };
    }

    if (status.status === "ready") {
      return {
        gameSlug: identity.gameSlug,
        status: "cached",
        source: this.#store.listSources(identity.gameSlug)[0],
        chunkCount: status.chunkCount,
        ...(errors.length
          ? {
              message:
                "Existing rules kept. Additional complete-rule candidates were unavailable or did not expose verifiable rule text.",
            }
          : {}),
      };
    }

    return {
      gameSlug: identity.gameSlug,
      status: "not-found",
      chunkCount: 0,
      message: errors.length
        ? "No rule source found. Candidate pages were unavailable, protected by sign-in, or did not contain verifiable rule text."
        : "No rule source found.",
    };
  }

  #canAttempt(candidateKey: string): boolean {
    const lastAttempt = this.#attemptedAt.get(candidateKey);
    return (
      lastAttempt === undefined || Date.now() - lastAttempt >= RETRY_COOLDOWN_MS
    );
  }

  async #fetchCandidate(url: string): Promise<FetchedDocument> {
    let current = new URL(url);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      for (let redirect = 0; redirect <= REDIRECT_LIMIT; redirect += 1) {
        await this.#assertSafeUrl(current);
        const response = await this.#fetch(current, {
          headers: {
            accept:
              "application/pdf,text/html,application/xhtml+xml,text/plain;q=0.9",
            "user-agent": "BGA-AI-Coach/0.1 rules-discovery",
          },
          redirect: "manual",
          signal: controller.signal,
        });
        if (isRedirect(response.status)) {
          const location = response.headers.get("location");
          if (!location)
            throw new Error("Rules candidate returned an empty redirect.");
          current = new URL(location, current);
          continue;
        }
        if (!response.ok)
          throw new Error(`Rules candidate returned HTTP ${response.status}.`);

        const contentType = (
          response.headers.get("content-type") ?? ""
        ).toLocaleLowerCase();
        const likelyPdf =
          contentType.includes("application/pdf") ||
          current.pathname.toLocaleLowerCase().endsWith(".pdf");
        const bytes = await readResponseBytes(
          response,
          likelyPdf ? PDF_LIMIT : HTML_LIMIT,
        );
        if (hasPdfMagic(bytes)) {
          return { kind: "pdf", finalUrl: current.toString(), bytes };
        }
        if (
          !contentType.includes("html") &&
          !contentType.includes("text") &&
          contentType
        ) {
          throw new Error(
            `Rules candidate returned unsupported content type ${contentType}.`,
          );
        }
        return {
          kind: "html",
          finalUrl: current.toString(),
          text: new TextDecoder().decode(bytes),
        };
      }
      throw new Error("Rules candidate exceeded the redirect limit.");
    } finally {
      clearTimeout(timeout);
    }
  }

  async #assertSafeUrl(url: URL): Promise<void> {
    if (url.protocol !== "https:")
      throw new Error("Automatic rule discovery only fetches HTTPS sources.");
    if (isBgaHost(url.hostname)) return;

    const hostname = stripIpv6Brackets(url.hostname.toLocaleLowerCase());
    if (isBlockedHostname(hostname))
      throw new Error("Automatic rule discovery rejected a private host.");
    const addresses = isIP(hostname)
      ? [hostname]
      : await this.#resolveHostname(hostname);
    if (!addresses.length || addresses.some((address) => !isPublicIp(address)))
      throw new Error("Automatic rule discovery rejected a private address.");
  }
}

function buildCandidates(
  identity: GameIdentity,
  visiblePage: VisiblePageSnapshot | undefined,
  modSources: readonly RulesSource[],
): DiscoveryCandidate[] {
  const mod = modSources.flatMap((source) =>
    source.url
      ? [
          {
            id: source.id,
            url: source.url,
            type: source.type,
            title: source.title,
            language: source.language,
            depth: 0,
          } satisfies DiscoveryCandidate,
        ]
      : [],
  );
  const visible = (visiblePage?.ruleLinks ?? []).flatMap((link) => {
    const url = normalizeRuleUrl(link.url);
    return url
      ? [
          {
            url,
            type: classifySourceType(url),
            title: link.title,
            depth: 0,
          } satisfies DiscoveryCandidate,
        ]
      : [];
  });
  const slug = encodeURIComponent(identity.gameSlug);
  return dedupeCandidates([
    ...mod,
    ...visible,
    {
      url: `https://boardgamearena.com/gamepanel?game=${slug}`,
      type: "bga-gamehelp",
      title: identity.displayName,
      depth: 0,
    },
    {
      url: `https://en.doc.boardgamearena.com/Gamehelp${slug}`,
      type: "bga-wiki",
      title: identity.displayName,
      depth: 0,
    },
  ]);
}

function candidateFromDiscoveredLink(
  link: { title: string; url: string },
  parent: DiscoveryCandidate,
): DiscoveryCandidate {
  const type = classifySourceType(link.url);
  return {
    url: link.url,
    type,
    depth: parent.depth + 1,
    title: parent.title ?? link.title,
    ...(parent.language ? { language: parent.language } : {}),
    ...(parent.type === "official-pdf" && parent.id ? { id: parent.id } : {}),
    ...(type === "official-pdf"
      ? {
          sourceUrl:
            parent.type === "official-html"
              ? parent.url
              : (parent.sourceUrl ?? link.url),
        }
      : {}),
  };
}

function dedupeCandidates(
  candidates: DiscoveryCandidate[],
): DiscoveryCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const normalized = normalizeRuleUrl(candidate.url);
    if (!normalized) return false;
    candidate.url = normalized;
    const key = canonicalCandidateKey(normalized);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function parseFetchedDocument(
  source: RulesSource,
  document: FetchedDocument,
): Promise<RuleChunk[]> {
  if (document.kind === "pdf") {
    return parseRulesPdf(source, document.bytes, {
      minCharacters: 80,
      maxPages: 200,
    });
  }
  if (!looksLikeRules(document.text)) return [];
  const chunks = parseRulesHtml(source, document.text, { minCharacters: 80 });
  const combined = chunks.map((chunk) => chunk.text).join(" ");
  return combined.length >= 400 && hasRuleSemantics(combined) ? chunks : [];
}

function buildSource(
  identity: GameIdentity,
  candidate: DiscoveryCandidate,
  kind: FetchedDocument["kind"],
): RulesSource {
  const sourceUrl = sanitizeSourceUrl(candidate.sourceUrl ?? candidate.url);
  return {
    id:
      candidate.id ??
      `auto:${identity.gameSlug}:${shortHash(sourceUrl ?? candidate.url)}`,
    gameSlug: identity.gameSlug,
    type:
      kind === "pdf"
        ? "official-pdf"
        : candidate.type === "bga-gamehelp" || candidate.type === "bga-wiki"
          ? candidate.type
          : "official-html",
    ...(sourceUrl ? { url: sourceUrl } : {}),
    title:
      candidate.title ?? identity.displayName ?? `${identity.gameSlug} rules`,
    ...(candidate.language
      ? { language: candidate.language }
      : identity.locale
        ? { language: identity.locale }
        : {}),
  };
}

function classifySourceType(url: string): RulesSource["type"] {
  const parsed = new URL(url);
  if (isBgaHost(parsed.hostname)) return "bga-gamehelp";
  return parsed.pathname.toLocaleLowerCase().endsWith(".pdf")
    ? "official-pdf"
    : "official-html";
}

function looksLikeRules(html: string): boolean {
  const text = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
  return text.length >= 700 && hasRuleSemantics(text);
}

function hasRuleSemantics(text: string): boolean {
  return /\b(setup|gameplay|turn|round|phase|actions?|players?|victory|scoring|combat|cards?)\b|规则|玩法|设置|回合|阶段|得分/u.test(
    text.toLocaleLowerCase(),
  );
}

async function readResponseBytes(
  response: Response,
  limit: number,
): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > limit)
    throw new Error(`Rules candidate exceeded the ${limit} byte limit.`);
  if (!response.body) return new Uint8Array(await response.arrayBuffer());

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    total += result.value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error(`Rules candidate exceeded the ${limit} byte limit.`);
    }
    chunks.push(result.value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function hasPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function isRedirect(status: number): boolean {
  return [301, 302, 303, 307, 308].includes(status);
}

function isBgaHost(hostname: string): boolean {
  const normalized = hostname.toLocaleLowerCase();
  return (
    normalized === "boardgamearena.com" ||
    normalized.endsWith(".boardgamearena.com")
  );
}

function isBlockedHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".lan") ||
    hostname.endsWith(".home") ||
    hostname.endsWith(".test") ||
    hostname.endsWith(".invalid") ||
    hostname.endsWith(".example")
  );
}

function isPublicIp(address: string): boolean {
  const normalized = stripIpv6Brackets(address.toLocaleLowerCase());
  const version = isIP(normalized);
  if (!version) return false;
  return !NON_PUBLIC_IPS.check(normalized, version === 4 ? "ipv4" : "ipv6");
}

function createNonPublicIpBlockList(): BlockList {
  const blockList = new BlockList();
  const ipv4Subnets: Array<[string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.0.2.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["198.51.100.0", 24],
    ["203.0.113.0", 24],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
  ];
  const ipv6Subnets: Array<[string, number]> = [
    ["::", 96],
    ["64:ff9b::", 96],
    ["64:ff9b:1::", 48],
    ["100::", 64],
    ["2001::", 23],
    ["2001:db8::", 32],
    ["2002::", 16],
    ["3fff::", 20],
    ["5f00::", 16],
    ["fc00::", 7],
    ["fe80::", 10],
    ["ff00::", 8],
  ];
  for (const [network, prefix] of ipv4Subnets)
    blockList.addSubnet(network, prefix, "ipv4");
  for (const [network, prefix] of ipv6Subnets)
    blockList.addSubnet(network, prefix, "ipv6");
  return blockList;
}

function stripIpv6Brackets(value: string): string {
  return value.startsWith("[") && value.endsWith("]")
    ? value.slice(1, -1)
    : value;
}

async function resolvePublicAddresses(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true, verbatim: true })).map(
    (entry) => entry.address,
  );
}

function sanitizeSourceUrl(value: string): string | undefined {
  const normalized = normalizeRuleUrl(value);
  if (!normalized) return undefined;
  const parsed = new URL(normalized);
  if (
    parsed.hostname === "s3.amazonaws.com" ||
    parsed.hostname.endsWith(".amazonaws.com")
  ) {
    for (const key of [...parsed.searchParams.keys()]) {
      if (
        key.toLocaleLowerCase().startsWith("x-amz-") ||
        key.toLocaleLowerCase().startsWith("response-content-")
      )
        parsed.searchParams.delete(key);
    }
  }
  return parsed.toString();
}

function canonicalCandidateKey(value: string): string {
  return sanitizeSourceUrl(value) ?? value;
}

function normalizeForComparison(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}
