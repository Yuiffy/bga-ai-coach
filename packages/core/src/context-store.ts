import { randomUUID } from "node:crypto";

import {
  contextKey,
  type GameIdentity,
  type GenericEvent,
  type GenericGameContext,
  type ObservedEventEnvelope,
  type VisibilityClaim,
  type VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";

import { sanitizeForCoach } from "./sanitize.js";

interface StoredContext {
  identity: GameIdentity;
  visiblePage: VisiblePageSnapshot;
  events: GenericEvent[];
  claims: VisibilityClaim[];
  updatedAt: number;
}

export interface ContextSummary {
  key: string;
  identity: GameIdentity;
  updatedAt: number;
  eventCount: number;
}

export class GenericContextStore {
  readonly #contexts = new Map<string, StoredContext>();
  readonly #maxEvents: number;

  constructor(maxEvents = 100) {
    this.#maxEvents = maxEvents;
  }

  ingest(envelope: ObservedEventEnvelope): GenericGameContext {
    const key = contextKey(envelope.identity);
    const current = this.#contexts.get(key) ?? {
      identity: envelope.identity,
      visiblePage: {},
      events: [],
      claims: [],
      updatedAt: envelope.timestamp,
    };

    const event: GenericEvent = {
      id: envelope.id ?? randomUUID(),
      timestamp: envelope.timestamp,
      source: envelope.source,
      ...(envelope.eventName ? { eventName: envelope.eventName } : {}),
      ...(envelope.endpoint ? { endpoint: envelope.endpoint } : {}),
      summary: summarizeEnvelope(envelope),
    };

    current.identity = envelope.identity;
    current.visiblePage = envelope.visibleAfter ?? current.visiblePage;
    current.events = [...current.events, event].slice(-this.#maxEvents);
    current.updatedAt = envelope.timestamp;
    this.#contexts.set(key, current);

    return sanitizeForCoach({
      identity: current.identity,
      visiblePage: current.visiblePage,
      recentEvents: current.events,
      visibilityClaims: current.claims,
    });
  }

  setVisibilityClaims(
    identity: GameIdentity,
    claims: VisibilityClaim[],
  ): GenericGameContext | undefined {
    const current = this.#contexts.get(contextKey(identity));
    if (!current) return undefined;
    current.claims = claims;
    return this.get(identity);
  }

  get(identity: GameIdentity): GenericGameContext | undefined {
    const current = this.#contexts.get(contextKey(identity));
    if (!current) return undefined;
    return sanitizeForCoach({
      identity: current.identity,
      visiblePage: current.visiblePage,
      recentEvents: current.events,
      visibilityClaims: current.claims,
    });
  }

  latest(): GenericGameContext | undefined {
    const current = [...this.#contexts.values()].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    )[0];
    if (!current) return undefined;
    return this.get(current.identity);
  }

  list(): ContextSummary[] {
    return [...this.#contexts.entries()]
      .map(([key, value]) => ({
        key,
        identity: value.identity,
        updatedAt: value.updatedAt,
        eventCount: value.events.length,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

function summarizeEnvelope(envelope: ObservedEventEnvelope): string {
  if (envelope.eventName) return `${envelope.source}: ${envelope.eventName}`;
  if (envelope.endpoint) {
    try {
      const url = new URL(envelope.endpoint, "https://boardgamearena.com");
      return `${envelope.source}: ${url.pathname}`;
    } catch {
      return `${envelope.source}: observed response`;
    }
  }
  return `${envelope.source}: visible page update`;
}
