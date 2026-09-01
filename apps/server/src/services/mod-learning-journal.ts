import type {
  EventSource,
  GenericGameContext,
  ObservedEventEnvelope,
  VisibleVisualElement,
} from "@bga-ai-coach/protocol";

type EvidenceScalar = string | number;
type JsonRecord = Record<string, unknown>;

interface EvidenceContext {
  schemaVersion: 1;
  sequence: number;
  timestamp: number;
  eventId: string;
  source: EventSource;
  endpoint?: string;
}

export interface LearnedRawEntity {
  entityKey: string;
  entityKind: string;
  instanceId: EvidenceScalar;
  typeArg?: EvidenceScalar;
  name?: string;
  rawPaths: string[];
  fields: Record<string, EvidenceScalar>;
}

export interface RawEntityLearningEvidence extends EvidenceContext {
  kind: "raw-entity";
  entity: LearnedRawEntity;
}

export interface VisualCorrelationLearningEvidence extends EvidenceContext {
  kind: "visual-correlation";
  matchedBy: string[];
  entity: LearnedRawEntity;
  visual: Pick<
    VisibleVisualElement,
    "key" | "id" | "containerId" | "data" | "asset"
  >;
}

export type ModLearningEvidence =
  RawEntityLearningEvidence | VisualCorrelationLearningEvidence;

const INSTANCE_ID_KEYS = [
  "id",
  "card_id",
  "cardId",
  "tile_id",
  "tileId",
  "token_id",
  "tokenId",
  "piece_id",
  "pieceId",
] as const;
const TYPE_ARG_KEYS = [
  "type_arg",
  "typeArg",
  "type_id",
  "typeId",
  "card_type",
  "cardType",
] as const;
const NAME_KEYS = ["name", "card_name", "cardName", "title"] as const;
const COPIED_FIELDS = [
  ...INSTANCE_ID_KEYS,
  ...TYPE_ARG_KEYS,
  ...NAME_KEYS,
  "location",
  "location_arg",
  "locationArg",
] as const;
const ENTITY_WORD =
  /(?:card|tile|token|piece|quest|building|meeple|worker|adventurer)/i;

export class ModLearningJournal {
  readonly #entities = new Map<string, LearnedRawEntity>();
  readonly #visuals = new Map<string, VisibleVisualElement>();
  readonly #entityEvidence = new Set<string>();
  readonly #correlationEvidence = new Set<string>();

  observe(
    envelope: ObservedEventEnvelope,
    safe: GenericGameContext,
    sequence: number,
    eventId: string,
  ): ModLearningEvidence[] {
    const context: EvidenceContext = {
      schemaVersion: 1,
      sequence,
      timestamp: envelope.timestamp,
      eventId,
      source: envelope.source,
      ...(envelope.endpoint ? { endpoint: envelope.endpoint } : {}),
    };
    const evidence: ModLearningEvidence[] = [];

    for (const observed of extractRawEntities(envelope.raw)) {
      const current = this.#entities.get(observed.entityKey);
      const merged = mergeEntity(current, observed);
      if (!current && this.#entities.size >= 2_000) continue;
      this.#entities.set(merged.entityKey, merged);
      const signature = JSON.stringify(merged);
      if (!this.#entityEvidence.has(signature)) {
        this.#entityEvidence.add(signature);
        evidence.push({ ...context, kind: "raw-entity", entity: merged });
      }
    }

    for (const visual of safe.visiblePage.visuals ?? []) {
      const key = visualEvidenceKey(visual);
      if (!this.#visuals.has(key) && this.#visuals.size >= 1_000) continue;
      this.#visuals.set(key, visual);
    }

    for (const entity of this.#entities.values()) {
      for (const visual of this.#visuals.values()) {
        const matchedBy = matchEntityToVisual(entity, visual);
        if (!matchedBy.length) continue;
        const signature = [
          entity.entityKey,
          visualEvidenceKey(visual),
          JSON.stringify(visual.asset.sprite ?? null),
        ].join("\u0000");
        if (this.#correlationEvidence.has(signature)) continue;
        this.#correlationEvidence.add(signature);
        evidence.push({
          ...context,
          kind: "visual-correlation",
          matchedBy,
          entity,
          visual: {
            key: visual.key,
            ...(visual.id ? { id: visual.id } : {}),
            ...(visual.containerId ? { containerId: visual.containerId } : {}),
            ...(visual.data ? { data: visual.data } : {}),
            asset: visual.asset,
          },
        });
      }
    }

    return evidence;
  }
}

function extractRawEntities(raw: unknown): LearnedRawEntity[] {
  const root = parseJson(raw);
  const entities: LearnedRawEntity[] = [];
  const seen = new WeakSet<object>();
  let visited = 0;

  const visit = (value: unknown, path: string, depth: number): void => {
    if (
      depth > 12 ||
      visited >= 20_000 ||
      entities.length >= 2_000 ||
      value === null ||
      typeof value !== "object"
    )
      return;
    if (seen.has(value)) return;
    seen.add(value);
    visited += 1;

    if (Array.isArray(value)) {
      value
        .slice(0, 5_000)
        .forEach((item, index) => visit(item, `${path}[${index}]`, depth + 1));
      return;
    }

    const record = value as JsonRecord;
    const instance = firstScalarField(record, INSTANCE_ID_KEYS);
    const typeArg = firstScalarField(record, TYPE_ARG_KEYS);
    const nameField = firstScalarField(record, NAME_KEYS);
    const entityKind = inferEntityKind(path, record);
    if (instance && (typeArg || (nameField && entityKind !== "entity"))) {
      const fields: Record<string, EvidenceScalar> = {};
      for (const key of COPIED_FIELDS) {
        const item = evidenceScalar(record[key]);
        if (item !== undefined) fields[key] = item;
      }
      entities.push({
        entityKey: `${entityKind}:${String(instance.value).toLocaleLowerCase()}`,
        entityKind,
        instanceId: instance.value,
        ...(typeArg ? { typeArg: typeArg.value } : {}),
        ...(typeof nameField?.value === "string"
          ? { name: nameField.value }
          : {}),
        rawPaths: [path.slice(0, 1_000)],
        fields,
      });
    }

    for (const [key, item] of Object.entries(record))
      visit(item, appendJsonPath(path, key), depth + 1);
  };

  visit(root, "$", 0);
  return entities;
}

function mergeEntity(
  current: LearnedRawEntity | undefined,
  observed: LearnedRawEntity,
): LearnedRawEntity {
  if (!current) return observed;
  return {
    ...current,
    ...observed,
    typeArg: observed.typeArg ?? current.typeArg,
    name: observed.name ?? current.name,
    rawPaths: [...new Set([...current.rawPaths, ...observed.rawPaths])].slice(
      -20,
    ),
    fields: { ...current.fields, ...observed.fields },
  };
}

function matchEntityToVisual(
  entity: LearnedRawEntity,
  visual: VisibleVisualElement,
): string[] {
  const matchedBy: string[] = [];
  const markers = [
    visual.key,
    visual.id,
    visual.containerId,
    ...Object.values(visual.data ?? {}),
  ].filter((value): value is string => Boolean(value));
  const idPattern = new RegExp(
    `(?:^|[^a-z0-9])${escapeRegExp(String(entity.instanceId))}(?:$|[^a-z0-9])`,
    "i",
  );
  if (markers.some((marker) => idPattern.test(marker)))
    matchedBy.push("instance-id");

  if (
    entity.typeArg !== undefined &&
    Object.entries(visual.data ?? {}).some(
      ([key, value]) =>
        /type|kind/i.test(key) && value === String(entity.typeArg),
    )
  )
    matchedBy.push("type-arg");

  const name = normalizeLabel(entity.name);
  const visibleName = normalizeLabel(
    [visual.label, visual.text].filter(Boolean).join(" "),
  );
  if (name && name.length >= 3 && visibleName.includes(name))
    matchedBy.push("name");

  return matchedBy;
}

function inferEntityKind(path: string, record: JsonRecord): string {
  const marker = `${path} ${Object.keys(record).join(" ")}`;
  const match = ENTITY_WORD.exec(marker);
  return match?.[0]?.toLocaleLowerCase() ?? "entity";
}

function firstScalarField(
  record: JsonRecord,
  keys: readonly string[],
): { key: string; value: EvidenceScalar } | undefined {
  for (const key of keys) {
    const value = evidenceScalar(record[key]);
    if (value !== undefined) return { key, value };
  }
  return undefined;
}

function evidenceScalar(value: unknown): EvidenceScalar | undefined {
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim())
    return value.trim().slice(0, 500);
  return undefined;
}

function appendJsonPath(path: string, key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key)
    ? `${path}.${key}`
    : `${path}[${JSON.stringify(key)}]`;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function visualEvidenceKey(visual: VisibleVisualElement): string {
  return `${visual.key}\u0000${visual.asset.url}`;
}

function normalizeLabel(value: string | undefined): string {
  return value?.replace(/\s+/g, " ").trim().toLocaleLowerCase() ?? "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
