const GAME_ENDPOINT_SUFFIX = /\.html$/i;
const NOTIFICATION_ENDPOINT = /notification/i;

export function isGameObservationEndpoint(
  endpoint: string | undefined,
  gameSlug: string,
): boolean {
  if (!endpoint || !/^[a-z0-9][a-z0-9-]*$/.test(gameSlug)) return false;

  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || !isBgaHost(url.hostname)) return false;

  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.toLocaleLowerCase());
  const endpointName = segments.at(-1);
  if (!endpointName || !GAME_ENDPOINT_SUFFIX.test(endpointName)) return false;

  const normalizedSlug = gameSlug.toLocaleLowerCase();
  const belongsToGame = segments.some(
    (segment, index) =>
      segment === normalizedSlug && segments[index + 1] === normalizedSlug,
  );
  const isTableNotification =
    segments.length >= 3 &&
    segments.at(-3) === "table" &&
    segments.at(-2) === "table" &&
    NOTIFICATION_ENDPOINT.test(endpointName);
  return belongsToGame || isTableNotification;
}

function isBgaHost(hostname: string): boolean {
  const value = hostname.toLocaleLowerCase();
  return (
    value === "boardgamearena.com" ||
    value.endsWith(".boardgamearena.com") ||
    value === "boardgamearena.net" ||
    value.endsWith(".boardgamearena.net")
  );
}
