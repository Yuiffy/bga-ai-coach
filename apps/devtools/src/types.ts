import type {
  CapturedEvent,
  GameIdentity,
  GenericEvent,
  GenericGameContext,
  PublicLLMSettings,
  RulesSource,
} from "@bga-ai-coach/protocol";

export interface CaptureStatus {
  active: boolean;
  eventCount: number;
  sessionCount: number;
  sessions: CaptureSessionStatus[];
  startedAt?: number;
  stoppedAt?: number;
}

export interface CaptureSessionStatus {
  sessionId: string;
  identity: GameIdentity;
  directory: string;
  eventCount: number;
  startedAt: number;
}

export interface CaptureManifest {
  schemaVersion: 1;
  sessionId: string;
  identity: GameIdentity;
  startedAt: number;
  stoppedAt?: number;
  status: "active" | "complete";
  eventCount: number;
}

export interface ModSummary {
  manifest: {
    id: string;
    gameSlug: string;
    displayName: string;
    version: string;
    description: string;
    evidenceStatus: string;
  };
  capabilities: string[];
  state?: unknown;
  unknownFields?: string[];
}

export interface ReplayFrame {
  index: number;
  total: number;
  event?: CapturedEvent;
  safeState?: GenericGameContext;
  modState?: unknown;
}

export interface ServerStatus {
  version: string;
  startedAt: number;
  connection: "connected" | "waiting";
  contextCount: number;
  latestContext?: GenericGameContext;
  rules?: {
    gameSlug: string;
    sourceCount: number;
    chunkCount: number;
    status: "ready" | "missing";
  };
  currentMod?: ModSummary;
  capture: CaptureStatus;
  replay?: { manifest?: CaptureManifest; frame?: ReplayFrame };
  ai: PublicLLMSettings;
  privacy: { localOnly: boolean; rawPersistence: boolean };
}

export interface RulesResponse {
  gameSlug: string;
  sourceCount: number;
  chunkCount: number;
  status: "ready" | "missing";
  sources: RulesSource[];
  message?: string;
}

export interface EventsResponse {
  identity?: GameIdentity;
  events: GenericEvent[];
}

export interface SessionsResponse {
  sessions: CaptureManifest[];
}

export interface ModsResponse {
  mods: ModSummary[];
}
