import {
  extractBgaGameId,
  normalizeRuleUrl,
  type DiscoveredRuleLink,
} from "@bga-ai-coach/rag";

export async function fetchBgaRuleCatalog(options: {
  html: string;
  pageUrl: URL;
  cookie: string;
  fetchImplementation: typeof fetch;
  signal: AbortSignal;
}): Promise<DiscoveredRuleLink[]> {
  const token = /\brequestToken\s*:\s*['"]([a-zA-Z0-9_-]{16,256})['"]/.exec(
    options.html,
  )?.[1];
  const gameSlug = options.pageUrl.searchParams.get("game");
  const gameId = extractBgaGameId(options.html);
  if (!token || !gameSlug || !gameId) return [];
  const url = new URL("/gamelist/gamelist/gameDetails.html", options.pageUrl);
  url.searchParams.set("game", gameSlug);
  const response = await options.fetchImplementation(url, {
    headers: {
      accept: "application/json",
      "X-Request-Token": token,
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    redirect: "error",
    signal: options.signal,
  });
  if (!response.ok)
    throw new Error(`BGA rule catalogue returned HTTP ${response.status}.`);
  const reader = response.body?.getReader();
  if (!reader) return [];
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 3_000_000)
        throw new Error("BGA rule catalogue exceeded the size limit.");
      parts.push(part.value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const data: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
  return parseBgaRuleCatalog(data, gameId);
}

export function parseBgaRuleCatalog(
  data: unknown,
  gameId: string,
): DiscoveredRuleLink[] {
  if (!isRecord(data) || data.status !== 1 || !isRecord(data.results))
    throw new Error("BGA's anonymous rule catalogue is unavailable.");
  const result = data.results;
  if (String(result.id) !== gameId || !Array.isArray(result.links)) return [];
  return result.links.slice(0, 200).flatMap((link) => {
    if (
      !isRecord(link) ||
      link.type !== "rules" ||
      link.status !== "valid" ||
      typeof link.url !== "string"
    )
      return [];
    const url = normalizeRuleUrl(link.url);
    if (!url) return [];
    const title =
      typeof link.label === "string" ? link.label.slice(0, 300) : "Rules";
    const pdf = new URL(url).pathname.toLowerCase().endsWith(".pdf");
    const filename = new URL(url).pathname.split("/").at(-1) ?? "";
    const supplement =
      /faq|errata|appendix|reference|player[ _-]?aid|expansion|automa|solo|\u6269\u5c55|\u64f4\u5145/i.test(
        `${title} ${filename}`,
      );
    if (/expansion|automa|\u6269\u5c55|\u64f4\u5145/i.test(`${title} ${url}`))
      return [];
    return [
      {
        title,
        url,
        ...(typeof link.lang === "string"
          ? { language: link.lang.slice(0, 20) }
          : {}),
        ...(pdf && !supplement
          ? { variantGroup: `bga:${gameId}:rulebook` }
          : {}),
      },
    ];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
