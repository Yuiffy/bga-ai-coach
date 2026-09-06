import type {
  GameIdentity,
  GenericEvent,
  GenericGameContext,
  JsonValue,
  RuleChunk,
  VisibilityClaim,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";

const MAX_DEPTH = 6;
const MAX_ARRAY_ITEMS = 100;
const MAX_OBJECT_KEYS = 100;
const MAX_STRING_LENGTH = 12_000;
const BLOCKED_KEY =
  /(?:secret|hidden|private|deck.?order|opponent.?hand|spectator|auth|token|password|cookie)/i;

export interface SanitizeForCoachInput {
  identity: GameIdentity;
  visiblePage?: VisiblePageSnapshot;
  recentEvents?: GenericEvent[];
  visibilityClaims?: VisibilityClaim[];
  retrievedRules?: RuleChunk[];
}

function boundString(value: string, max = MAX_STRING_LENGTH): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function safeClone(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
): JsonValue | undefined {
  if (depth > MAX_DEPTH) return undefined;
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return boundString(value);
  if (typeof value !== "object") return undefined;

  if (seen.has(value)) return undefined;
  seen.add(value);

  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (const item of value.slice(0, MAX_ARRAY_ITEMS)) {
      const safe = safeClone(item, depth + 1, seen);
      if (safe !== undefined) items.push(safe);
    }
    return items;
  }

  const result: Record<string, JsonValue> = {};
  for (const [key, item] of Object.entries(value).slice(0, MAX_OBJECT_KEYS)) {
    if (BLOCKED_KEY.test(key)) continue;
    const safe = safeClone(item, depth + 1, seen);
    if (safe !== undefined) result[key.slice(0, 160)] = safe;
  }
  return result;
}

function sanitizeVisiblePage(value?: VisiblePageSnapshot): VisiblePageSnapshot {
  if (!value) return {};

  const actions = value.actions
    ?.slice(0, 100)
    .map((action) => ({
      ...(action.id ? { id: boundString(action.id, 160) } : {}),
      label: boundString(action.label, 300),
      ...(action.enabled !== undefined ? { enabled: action.enabled } : {}),
      ...(action.kind ? { kind: action.kind } : {}),
    }))
    .filter((action) => action.label.length > 0);

  const fields: Record<string, string | number | boolean | null> = {};
  for (const [key, fieldValue] of Object.entries(value.fields ?? {}).slice(
    0,
    200,
  )) {
    if (BLOCKED_KEY.test(key)) continue;
    fields[boundString(key, 160)] =
      typeof fieldValue === "string"
        ? boundString(fieldValue, 2_000)
        : fieldValue;
  }

  const ruleLinks = value.ruleLinks
    ?.filter((link) => {
      try {
        const url = new URL(link.url);
        return url.protocol === "https:" || url.protocol === "http:";
      } catch {
        return false;
      }
    })
    .slice(0, 20)
    .map((link) => ({
      title: boundString(link.title, 300),
      url: link.url.slice(0, 2_000),
    }));

  const visuals = value.visuals
    ?.slice(0, 240)
    .flatMap((visual) => {
      const url = safeBgaAssetUrl(visual.asset.url);
      if (!url) return [];
      const data: Record<string, string> = {};
      for (const [key, item] of Object.entries(visual.data ?? {}).slice(
        0,
        20,
      )) {
        if (BLOCKED_KEY.test(key)) continue;
        data[boundString(key, 120)] = boundString(item, 500);
      }
      return [
        {
          key: boundString(visual.key, 240),
          ...(visual.tag ? { tag: boundString(visual.tag, 40) } : {}),
          ...(visual.id ? { id: boundString(visual.id, 200) } : {}),
          ...(visual.containerId
            ? { containerId: boundString(visual.containerId, 200) }
            : {}),
          ...(visual.classes?.length
            ? {
                classes: visual.classes
                  .slice(0, 16)
                  .map((item) => boundString(item, 120))
                  .filter(Boolean),
              }
            : {}),
          ...(visual.text ? { text: boundString(visual.text, 500) } : {}),
          ...(visual.label ? { label: boundString(visual.label, 500) } : {}),
          ...(Object.keys(data).length ? { data } : {}),
          ...(visual.box
            ? {
                box: {
                  x: visual.box.x,
                  y: visual.box.y,
                  width: visual.box.width,
                  height: visual.box.height,
                },
              }
            : {}),
          asset: {
            kind: visual.asset.kind,
            url,
            ...(visual.asset.backgroundPosition
              ? {
                  backgroundPosition: boundString(
                    visual.asset.backgroundPosition,
                    200,
                  ),
                }
              : {}),
            ...(visual.asset.backgroundSize
              ? {
                  backgroundSize: boundString(visual.asset.backgroundSize, 200),
                }
              : {}),
            ...(visual.asset.naturalWidth !== undefined
              ? { naturalWidth: visual.asset.naturalWidth }
              : {}),
            ...(visual.asset.naturalHeight !== undefined
              ? { naturalHeight: visual.asset.naturalHeight }
              : {}),
            ...(visual.asset.sprite
              ? { sprite: { ...visual.asset.sprite } }
              : {}),
          },
        },
      ];
    })
    .filter((visual) => visual.key.length > 0);

  return {
    ...(value.title ? { title: boundString(value.title, 500) } : {}),
    ...(value.logs?.length
      ? {
          logs: value.logs
            .slice(-40)
            .map((log) => ({
              id: boundString(log.id, 200),
              text: boundString(log.text, 1_000),
            }))
            .filter((log) => log.id && log.text),
        }
      : {}),
    ...(value.text ? { text: boundString(value.text) } : {}),
    ...(actions?.length ? { actions } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(ruleLinks?.length ? { ruleLinks } : {}),
    ...(visuals?.length ? { visuals } : {}),
  };
}

function safeBgaAssetUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLocaleLowerCase();
    if (
      url.protocol !== "https:" ||
      (hostname !== "boardgamearena.com" &&
        !hostname.endsWith(".boardgamearena.com") &&
        hostname !== "boardgamearena.net" &&
        !hostname.endsWith(".boardgamearena.net"))
    )
      return undefined;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

export function sanitizeVisibilityClaims(
  claims: VisibilityClaim[] = [],
): Record<string, JsonValue> {
  const safeState: Record<string, JsonValue> = {};

  for (const claim of claims.slice(0, 200)) {
    if (claim.visibility !== "public" && claim.visibility !== "current-player")
      continue;
    if (claim.evidence !== "visible-dom" && claim.evidence !== "verified-mod")
      continue;
    if (!claim.key || BLOCKED_KEY.test(claim.key)) continue;
    const value = safeClone(claim.value, 0, new WeakSet<object>());
    if (value !== undefined) safeState[boundString(claim.key, 160)] = value;
  }

  return safeState;
}

export function sanitizeForCoach(
  input: SanitizeForCoachInput,
): GenericGameContext {
  const safeState = sanitizeVisibilityClaims(input.visibilityClaims);
  const recentEvents = (input.recentEvents ?? []).slice(-100).map((event) => ({
    id: boundString(event.id, 100),
    timestamp: event.timestamp,
    source: event.source,
    ...(event.eventName
      ? { eventName: boundString(event.eventName, 200) }
      : {}),
    ...(event.endpoint ? { endpoint: boundString(event.endpoint, 2_000) } : {}),
    ...(event.summary ? { summary: boundString(event.summary, 500) } : {}),
  }));

  return {
    identity: { ...input.identity },
    visiblePage: sanitizeVisiblePage(input.visiblePage),
    ...(Object.keys(safeState).length ? { safeState } : {}),
    recentEvents,
    ...(input.retrievedRules?.length
      ? {
          retrievedRules: input.retrievedRules.slice(0, 12).map((chunk) => ({
            ...chunk,
            title: boundString(chunk.title, 500),
            headingPath: chunk.headingPath
              .slice(0, 10)
              .map((heading) => boundString(heading, 300)),
            text: boundString(chunk.text, 8_000),
          })),
        }
      : {}),
  };
}
