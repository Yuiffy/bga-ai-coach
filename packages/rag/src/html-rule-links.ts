import * as cheerio from "cheerio";

export interface DiscoveredRuleLink {
  title: string;
  url: string;
}

const RULE_LINK_PATTERN =
  /\b(rulebook|rules?|gamehelp|filepage|download|how[ -]?to[ -]?play)\b|regles|reglas|regras|regel|regole|spielregel|livro de regras|遊び方|ルール|规则|規則|玩法|규칙/u;

export function extractRuleLinksFromHtml(
  html: string,
  baseUrl: string,
  limit = 40,
): DiscoveredRuleLink[] {
  const $ = cheerio.load(html);
  const links: DiscoveredRuleLink[] = [];
  const seen = new Set<string>();

  $("a[href]").each((_, element) => {
    if (links.length >= limit) return false;
    if (
      $(element).closest(
        "nav,header,footer,aside,form,.mw-navigation,.vector-menu,.sidebar",
      ).length
    )
      return;
    const href = $(element).attr("href")?.trim();
    if (!href) return;

    const url = normalizeRuleUrl(href, baseUrl);
    if (!url || seen.has(url)) return;
    const title = normalizeText(
      $(element).attr("aria-label") ??
        $(element).attr("title") ??
        $(element).text() ??
        "Rules",
    ).slice(0, 300);
    const haystack = `${title} ${safeDecode(url)}`.toLocaleLowerCase();
    if (!isLikelyRuleLink(haystack, url)) return;

    seen.add(url);
    links.push({ title: title || "Rules", url });
  });

  return links;
}

export function normalizeRuleUrl(
  value: string,
  baseUrl?: string,
): string | undefined {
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

  if (parsed.protocol !== "https:") return undefined;
  parsed.hash = "";
  return parsed.toString();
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
