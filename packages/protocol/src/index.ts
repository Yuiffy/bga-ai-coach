import { z } from "zod";

export const EVENT_SOURCES = [
  "initial",
  "fetch",
  "xhr",
  "notification",
  "websocket",
  "dom",
] as const;

export type EventSource = (typeof EVENT_SOURCES)[number];
export type Visibility = "public" | "current-player" | "unknown" | "hidden";
export type CoachMode = "rules" | "explain" | "hint";
export type JsonScalar = string | number | boolean | null;
export type JsonValue = JsonScalar | JsonValue[] | { [key: string]: JsonValue };

export interface GameIdentity {
  platform: "bga";
  gameSlug: string;
  displayName?: string;
  tableId?: string;
  playerId?: string;
  locale?: string;
}

export interface VisibleAction {
  id?: string;
  label: string;
  enabled?: boolean;
  kind?: "button" | "link" | "menuitem" | "other";
}

export interface VisibleRuleLink {
  title: string;
  url: string;
}

export interface VisibleElementBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisibleSpriteCrop {
  columns: number;
  rows: number;
  column: number;
  row: number;
}

export interface VisibleAssetReference {
  kind: "image" | "background";
  url: string;
  backgroundPosition?: string;
  backgroundSize?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  sprite?: VisibleSpriteCrop;
}

export interface VisibleVisualElement {
  key: string;
  tag?: string;
  id?: string;
  containerId?: string;
  classes?: string[];
  text?: string;
  label?: string;
  data?: Record<string, string>;
  box?: VisibleElementBox;
  asset: VisibleAssetReference;
}

export interface VisiblePageSnapshot {
  title?: string;
  text?: string;
  actions?: VisibleAction[];
  fields?: Record<string, JsonScalar>;
  ruleLinks?: VisibleRuleLink[];
  visuals?: VisibleVisualElement[];
  logs?: Array<{ id: string; text: string }>;
}

export interface GenericEvent {
  id: string;
  timestamp: number;
  source: EventSource;
  eventName?: string;
  endpoint?: string;
  summary?: string;
}

export interface RulesSource {
  id: string;
  gameSlug: string;
  type:
    "bga-gamehelp" | "bga-wiki" | "official-html" | "official-pdf" | "manual";
  url?: string;
  title?: string;
  language?: string;
}

export interface RuleChunk {
  id: string;
  gameSlug: string;
  sourceId: string;
  title: string;
  headingPath: string[];
  text: string;
  sourceUrl?: string;
  rank?: number;
}

export interface GenericGameContext {
  identity: GameIdentity;
  visiblePage: VisiblePageSnapshot;
  safeState?: unknown;
  recentEvents: GenericEvent[];
  retrievedRules?: RuleChunk[];
}

export interface VisibilityClaim {
  key: string;
  value: unknown;
  visibility: Visibility;
  evidence: "visible-dom" | "verified-mod";
}

export interface ObservedEventEnvelope {
  id?: string;
  identity: GameIdentity;
  timestamp: number;
  source: EventSource;
  eventName?: string;
  endpoint?: string;
  raw?: unknown;
  visibleBefore?: VisiblePageSnapshot;
  visibleAfter?: VisiblePageSnapshot;
}

export interface ChangedVisibleField {
  key: string;
  before?: JsonScalar;
  after?: JsonScalar;
}

export interface CapturedEvent extends ObservedEventEnvelope {
  id: string;
  safe?: GenericGameContext;
  changedVisibleFields?: ChangedVisibleField[];
}

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMRequest {
  signal?: AbortSignal;
  model?: string;
  messages: LLMMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface LLMResponse {
  content: string;
  model?: string;
  finishReason?: string;
  usage?: LLMUsage;
}

export interface LLMUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cachedPromptTokens?: number;
}

export interface LLMProvider {
  chat(request: LLMRequest): Promise<LLMResponse>;
}

export interface CoachAskRequest {
  mode: CoachMode;
  identity: GameIdentity;
  question: string;
  conversationId?: string;
  narration?: CoachNarration;
}

export interface CoachNarration {
  kind: "introduction" | "update";
  detail: "brief" | "normal" | "detailed";
  changes: string[];
}

export interface CoachCitation {
  label?: string;
  chunkId: string;
  title: string;
  sourceUrl?: string;
}

export interface CoachRuleBundle {
  version: string;
  sourceCount: number;
  chunkCount: number;
  characterCount: number;
}

export interface CoachConversationMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  mode?: CoachMode;
  citations?: CoachCitation[];
  narration?: CoachNarration;
}

export interface CoachConversation {
  id: string;
  identity: GameIdentity;
  messages: CoachConversationMessage[];
  ruleBundle: CoachRuleBundle;
  createdAt: number;
  updatedAt: number;
}

export interface CoachAskResponse {
  mode: CoachMode;
  answer: string;
  citations: CoachCitation[];
  providerConfigured: boolean;
  conversation: CoachConversation;
  usage?: LLMUsage;
}

export interface PublicLLMSettings {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
}

const BOUNDED_TEXT = 12_000;

export const GameIdentitySchema = z
  .object({
    platform: z.literal("bga"),
    gameSlug: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9-]*$/),
    displayName: z.string().trim().min(1).max(200).optional(),
    tableId: z.string().trim().min(1).max(80).optional(),
    playerId: z.string().trim().min(1).max(80).optional(),
    locale: z.string().trim().min(2).max(20).optional(),
  })
  .strict();

export const VisibleActionSchema = z
  .object({
    id: z.string().max(160).optional(),
    label: z.string().trim().min(1).max(300),
    enabled: z.boolean().optional(),
    kind: z.enum(["button", "link", "menuitem", "other"]).optional(),
  })
  .strict();

const VisibleSpriteCropSchema = z
  .object({
    columns: z.number().int().min(1).max(100),
    rows: z.number().int().min(1).max(100),
    column: z.number().int().min(0).max(99),
    row: z.number().int().min(0).max(99),
  })
  .strict();

const VisibleVisualElementSchema = z
  .object({
    key: z.string().trim().min(1).max(240),
    tag: z.string().trim().min(1).max(40).optional(),
    id: z.string().max(200).optional(),
    containerId: z.string().max(200).optional(),
    classes: z.array(z.string().max(120)).max(16).optional(),
    text: z.string().max(500).optional(),
    label: z.string().max(500).optional(),
    data: z.record(z.string().max(500)).optional(),
    box: z
      .object({
        x: z.number().finite(),
        y: z.number().finite(),
        width: z.number().finite().nonnegative(),
        height: z.number().finite().nonnegative(),
      })
      .strict()
      .optional(),
    asset: z
      .object({
        kind: z.enum(["image", "background"]),
        url: z.string().url().max(2_000),
        backgroundPosition: z.string().max(200).optional(),
        backgroundSize: z.string().max(200).optional(),
        naturalWidth: z.number().int().nonnegative().max(100_000).optional(),
        naturalHeight: z.number().int().nonnegative().max(100_000).optional(),
        sprite: VisibleSpriteCropSchema.optional(),
      })
      .strict(),
  })
  .strict();

export const VisiblePageSnapshotSchema = z
  .object({
    logs: z
      .array(
        z
          .object({
            id: z.string().min(1).max(200),
            text: z.string().min(1).max(1_000),
          })
          .strict(),
      )
      .max(40)
      .optional(),
    title: z.string().max(500).optional(),
    text: z.string().max(BOUNDED_TEXT).optional(),
    actions: z.array(VisibleActionSchema).max(100).optional(),
    fields: z
      .record(
        z.union([
          z.string().max(2_000),
          z.number().finite(),
          z.boolean(),
          z.null(),
        ]),
      )
      .optional(),
    ruleLinks: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(300),
            url: z.string().url().max(2_000),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    visuals: z.array(VisibleVisualElementSchema).max(240).optional(),
  })
  .strict();

export const ObservedEventEnvelopeSchema = z
  .object({
    id: z.string().max(100).optional(),
    identity: GameIdentitySchema,
    timestamp: z.number().int().nonnegative(),
    source: z.enum(EVENT_SOURCES),
    eventName: z.string().trim().min(1).max(200).optional(),
    endpoint: z.string().max(2_000).optional(),
    raw: z.unknown().optional(),
    visibleBefore: VisiblePageSnapshotSchema.optional(),
    visibleAfter: VisiblePageSnapshotSchema.optional(),
  })
  .strict();

export const CoachAskRequestSchema = z
  .object({
    mode: z.enum(["rules", "explain", "hint"]),
    identity: GameIdentitySchema,
    question: z.string().trim().min(1).max(4_000),
    conversationId: z.string().uuid().optional(),
    narration: z
      .object({
        kind: z.enum(["introduction", "update"]),
        detail: z.enum(["brief", "normal", "detailed"]),
        changes: z.array(z.string().min(1).max(1_000)).max(40),
      })
      .strict()
      .optional(),
  })
  .strict();

export const RulesSourceSchema = z
  .object({
    id: z.string().min(1).max(160),
    gameSlug: GameIdentitySchema.shape.gameSlug,
    type: z.enum([
      "bga-gamehelp",
      "bga-wiki",
      "official-html",
      "official-pdf",
      "manual",
    ]),
    url: z.string().url().max(2_000).optional(),
    title: z.string().max(500).optional(),
    language: z.string().max(20).optional(),
  })
  .strict();

export function contextKey(identity: GameIdentity): string {
  return [
    identity.gameSlug,
    identity.tableId ?? "-",
    identity.playerId ?? "-",
  ].join(":");
}
