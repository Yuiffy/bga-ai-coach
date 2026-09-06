export function gameSlugFromUrl(
  value: string | URL | undefined,
): string | undefined {
  if (!value) return undefined;
  try {
    const url =
      typeof value === "string"
        ? new URL(value, "https://boardgamearena.com")
        : value;
    return (
      normalizeGameSlug(url.searchParams.get("game") ?? undefined) ??
      slugFromPath(url.pathname)
    );
  } catch {
    return undefined;
  }
}

export function slugFromPath(pathname: string): string | undefined {
  // Only BGA's versioned game route is evidence of a game identity.
  return /^\/\d+\/([a-z][a-z0-9-]{1,79})\/?$/i.exec(pathname)?.[1];
}

export function normalizeGameSlug(
  value: string | undefined,
): string | undefined {
  if (!value) return undefined;
  const normalized = value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) return undefined;
  const aliases: Record<string, string> = {
    lostruinsofarnak: "arnak",
    "lost-ruins-of-arnak": "arnak",
  };
  return aliases[normalized] ?? normalized;
}
