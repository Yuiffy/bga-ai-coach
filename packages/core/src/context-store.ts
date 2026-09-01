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

  setEventSummary(
    identity: GameIdentity,
    eventId: string,
    summary: string,
  ): GenericGameContext | undefined {
    const current = this.#contexts.get(contextKey(identity));
    if (!current) return undefined;
    const event = current.events.find((candidate) => candidate.id === eventId);
    if (!event) return undefined;
    event.summary = summary;
    return this.get(identity);
  }

  get(identity: GameIdentity): GenericGameContext | undefined {
    const current = this.#contexts.get(contextKey(identity));
    if (!current) return undefined;
    return safeContext(current);
  }

  getForTable(identity: GameIdentity): GenericGameContext | undefined {
    if (!identity.tableId) return this.get(identity);
    const candidates = [...this.#contexts.values()]
      .filter(
        (context) =>
          context.identity.gameSlug === identity.gameSlug &&
          context.identity.tableId === identity.tableId &&
          (!identity.playerId ||
            !context.identity.playerId ||
            context.identity.playerId === identity.playerId),
      )
      .sort(
        (a, b) =>
          visibleContextScore(b) - visibleContextScore(a) ||
          b.updatedAt - a.updatedAt,
      );
    const current = candidates[0];
    return current ? safeContext(current) : this.get(identity);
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

function safeContext(context: StoredContext): GenericGameContext {
  return sanitizeForCoach({
    identity: context.identity,
    visiblePage: context.visiblePage,
    recentEvents: context.events,
    visibilityClaims: context.claims,
  });
}

function visibleContextScore(context: StoredContext): number {
  const page = context.visiblePage;
  return (
    (page.text?.length ?? 0) +
    (page.title?.length ?? 0) +
    (page.actions?.length ?? 0) * 40 +
    Object.keys(page.fields ?? {}).length * 80 +
    (page.ruleLinks?.length ?? 0) * 20
  );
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
