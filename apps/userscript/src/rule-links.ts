const RULE_LINK_PATTERN =
  /\b(rulebook|rules?|gamehelp|filepage|download|how[ -]?to[ -]?play)\b|regles|reglas|regras|regel|regole|spielregel|livro de regras|遊び方|ルール|规则|規則|玩法|규칙/u;

export function isLikelyRuleLink(title: string, url: string): boolean {
  const haystack = `${title} ${safeDecode(url)}`.toLocaleLowerCase();
  try {
    if (
      /(?:special:|特殊:|wiki_formatting|recentchanges|最近更改)/iu.test(
        safeDecode(new URL(url).pathname),
      )
    )
      return false;
  } catch {
    return false;
  }
  if (RULE_LINK_PATTERN.test(haystack)) return true;
  return new URL(url).pathname.toLocaleLowerCase().endsWith(".pdf");
}

export function normalizeVisibleRuleUrl(value: string): string | undefined {
  let parsed: URL;
  try {
    const baseUrl =
      typeof location === "undefined"
        ? "https://boardgamearena.com/"
        : location.href;
    parsed = new URL(value, baseUrl);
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

function isBgaHost(hostname: string): boolean {
  const value = hostname.toLocaleLowerCase();
  return (
    value === "boardgamearena.com" || value.endsWith(".boardgamearena.com")
  );
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
