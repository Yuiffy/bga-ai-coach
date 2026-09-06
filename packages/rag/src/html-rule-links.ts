import * as cheerio from "cheerio";

export interface DiscoveredRuleLink {
  title: string;
  url: string;
  language?: string;
  kind?: "publisher" | "game";
  variantGroup?: string;
}

const RULE_LINK_PATTERN =
  /\b(rulebook|rules?|filepage|download|faq|errata|appendix|reference|player[ -]?aid|how[ -]?to[ -]?play)\b|gamehelp[a-z0-9]*|r[eè]gles|reglas|regras|regel|regole|spielregel|livro de regras|遊び方|ルール|规则|規則|玩法|규칙/u;

const LANGUAGES: Record<string, string> = {
  english: "en",
  chinese: "zh",
  german: "de",
  french: "fr",
  spanish: "es",
  italian: "it",
  portuguese: "pt",
  "brazilian-portuguese": "pt",
  dutch: "nl",
  polish: "pl",
  russian: "ru",
  czech: "cs",
  japanese: "ja",
  korean: "ko",
};

export interface RuleLinkOptions {
  gameSlug?: string;
  publisherIndex?: boolean;
}

export function extractBgaGameId(html: string): string | undefined {
  const id = cheerio.load(html)("#game_id").text().trim();
  return /^\d+$/.test(id) ? id : undefined;
}

export function extractRuleLinksFromHtml(
  html: string,
  baseUrl: string,
  limit = 40,
  options: RuleLinkOptions = {},
): DiscoveredRuleLink[] {
  const $ = cheerio.load(html);
  const links: DiscoveredRuleLink[] = [];
  const seen = new Set<string>();

  let section = "";
  $("h1,h2,h3,h4,a[href]").each((_, element) => {
    if (links.length >= limit) return false;
    if (element.tagName !== "a") {
      section = normalizeText($(element).text());
      return;
    }
    const href = $(element).attr("href")?.trim();
    if (!href || href.startsWith("#")) return;

    const url = normalizeRuleUrl(href, baseUrl);
    if (!url || seen.has(url) || url === normalizeRuleUrl(baseUrl)) return;
    const title = normalizeText(
      $(element).attr("aria-label") ??
        $(element).attr("title") ??
        $(element).text() ??
        "Rules",
    ).slice(0, 300);
    const parsed = new URL(url);
    const base = new URL(baseUrl);
    if (/\.(?:png|jpe?g|gif|webp|mp4|webm|zip)$/i.test(parsed.pathname)) return;
    const gamePage =
      options.publisherIndex &&
      options.gameSlug &&
      parsed.origin === new URL(baseUrl).origin &&
      matchesGamePage(parsed.pathname, options.gameSlug);
    const publisher =
      isBgaHost(new URL(baseUrl).hostname) &&
      !isBgaHost(parsed.hostname) &&
      ($(element).closest("#thankyou").length > 0 ||
        $(element).find('img[alt="publisher"]').length > 0);
    if (
      $(element).closest(
        "nav,header,footer,aside,form,.mw-navigation,.vector-menu,.sidebar",
      ).length &&
      !gamePage
    )
      return;
    if (options.publisherIndex && !gamePage) return;
    if (
      !isBgaHost(base.hostname) &&
      !isBgaHost(parsed.hostname) &&
      parsed.origin !== base.origin &&
      !isDocumentLink(parsed) &&
      !(options.gameSlug && matchesGamePage(parsed.pathname, options.gameSlug))
    )
      return;
    if (
      !isBgaHost(base.hostname) &&
      !options.publisherIndex &&
      parsed.origin === base.origin &&
      base.pathname !== "/" &&
      !isDocumentLink(parsed) &&
      !parsed.pathname.startsWith(`${base.pathname.replace(/\/$/, "")}/`) &&
      !/\/(rules?|rulebook|faq|errata|downloads?|appendix)\/?$/i.test(
        parsed.pathname,
      ) &&
      !(options.gameSlug && matchesGamePage(parsed.pathname, options.gameSlug))
    )
      return;
    if (
      options.gameSlug &&
      /\b(expansion|automa)\b/i.test(`${title} ${parsed.pathname}`) &&
      !/expansion|automa/i.test(options.gameSlug)
    )
      return;
    const language =
      LANGUAGES[title.toLowerCase()] ??
      $(element).attr("hreflang")?.split("-")[0];
    const languageDocument =
      language &&
      RULE_LINK_PATTERN.test(section.toLowerCase()) &&
      isDocumentLink(parsed);
    const haystack = `${title} ${safeDecode(url)}`.toLocaleLowerCase();
    if (
      !publisher &&
      !gamePage &&
      !languageDocument &&
      !isLikelyRuleLink(haystack, url)
    )
      return;

    seen.add(url);
    links.push({
      title: languageDocument ? `${section} - ${title}` : title || "Rules",
      url,
      ...(language ? { language } : {}),
      ...(publisher
        ? { kind: "publisher" as const }
        : gamePage
          ? { kind: "game" as const }
          : {}),
      ...(languageDocument ? { variantGroup: `${baseUrl}#${section}` } : {}),
    });
  });

  return links;
}

export function normalizeRuleUrl(
  value: string,
  baseUrl?: string,
): string | undefined {
  if (value.trim().startsWith("#")) return undefined;
  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(value, baseUrl) : new URL(value);
  } catch {
    return undefined;
  }

  if (isBgaHost(parsed.hostname) && parsed.pathname === "/link") {
    const nested = parsed.searchParams.get("url");
    if (nested) {
      try {
        parsed = new URL(nested);
      } catch {
        return undefined;
      }
    }
  }

  // Upgrade old publisher links without ever requesting plaintext HTTP.
  if (parsed.protocol === "http:") parsed.protocol = "https:";
  if (parsed.protocol !== "https:" || parsed.username || parsed.password)
    return undefined;
  if (/\.(?:php|html?)$/i.test(parsed.hostname)) return undefined;
  if (isBgaHost(parsed.hostname) && !isBgaRulePath(parsed)) return undefined;
  parsed.hash = "";
  return parsed.toString();
}

function matchesGamePage(pathname: string, gameSlug: string): boolean {
  const name = (pathname.split("/").filter(Boolean).at(-1) ?? "")
    .toLowerCase()
    .replace(
      /-(?:(?:\d+(?:st|nd|rd|th)?|first|second|third)-edition|deluxe(?:-edition)?|standard(?:-edition)?|board-game)$/,
      "",
    );
  const slug = gameSlug.replace(/[^a-z0-9]/g, "");
  return (
    name.replace(/[^a-z0-9]/g, "") === slug || name.split("-").at(-1) === slug
  );
}

export function ruleDocumentDownloadUrl(value: string): string {
  const url = new URL(value);
  if (url.hostname === "drive.google.com") {
    const id =
      /^\/file\/d\/([a-zA-Z0-9_-]+)/.exec(url.pathname)?.[1] ??
      url.searchParams.get("id");
    if (id && /^[a-zA-Z0-9_-]+$/.test(id))
      return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
  }
  if (url.hostname === "www.dropbox.com" || url.hostname === "dropbox.com")
    url.searchParams.set("dl", "1");
  return url.toString();
}

function isDocumentLink(url: URL): boolean {
  return (
    url.pathname.toLowerCase().endsWith(".pdf") ||
    url.hostname === "drive.google.com" ||
    url.hostname === "www.dropbox.com" ||
    url.hostname === "dropbox.com"
  );
}

function isBgaRulePath(url: URL): boolean {
  return (
    /^\/Gamehelp[^/]+/i.test(url.pathname) ||
    (url.pathname === "/gamepanel" && Boolean(url.searchParams.get("game"))) ||
    url.pathname.toLowerCase().endsWith(".pdf")
  );
}

function isLikelyRuleLink(haystack: string, url: string): boolean {
  if (
    /(?:special:|特殊:|wiki_formatting|recentchanges|最近更改)/iu.test(
      safeDecode(new URL(url).pathname),
    )
  )
    return false;
  if (RULE_LINK_PATTERN.test(haystack)) return true;
  try {
    return new URL(url).pathname.toLocaleLowerCase().endsWith(".pdf");
  } catch {
    return false;
  }
}

function isBgaHost(hostname: string): boolean {
  const value = hostname.toLocaleLowerCase();
  return (
    value === "boardgamearena.com" || value.endsWith(".boardgamearena.com")
  );
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
