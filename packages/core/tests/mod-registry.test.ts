import { describe, expect, it } from "vitest";

import { defineGameMod } from "@bga-ai-coach/mod-sdk";
import type {
  GenericEvent,
  GenericGameContext,
  ObservedEventEnvelope,
} from "@bga-ai-coach/protocol";

import { GenericContextStore, ModRegistry } from "../src/index.js";

const context: GenericGameContext = {
  identity: { platform: "bga", gameSlug: "sample", tableId: "42" },
  visiblePage: {},
  recentEvents: [],
};

const event: GenericEvent = {
  id: "one",
  timestamp: 1,
  source: "dom",
};

describe("Mod registry", () => {
  it("falls back cleanly when no Mod exists and applies optional parsers when present", () => {
    const registry = new ModRegistry();
    expect(registry.apply(context, event)).toBeUndefined();

    registry.register(
      defineGameMod({
        manifest: {
          id: "sample",
          gameSlug: "sample",
          displayName: "Sample",
          version: "0.1.0",
          description: "Fixture Mod",
          evidenceStatus: "synthetic-fixtures",
        },
        parser: {
          createInitialState: () => ({ state: { events: 0 } }),
          applyEvent: (state: { events: number }) => ({
            state: { events: state.events + 1 },
          }),
        },
      }),
    );

    expect(registry.apply(context, event)?.state).toEqual({ events: 0 });
    expect(registry.apply(context, { ...event, id: "two" })?.state).toEqual({
      events: 1,
    });
  });

  it("withholds raw envelopes from visible-only parsers", () => {
    let receivedObservation: ObservedEventEnvelope | undefined;
    const registry = new ModRegistry();
    registry.register(
      defineGameMod({
        manifest: {
          id: "sample",
          gameSlug: "sample",
          displayName: "Sample",
          version: "0.1.0",
          description: "Visible-only fixture",
          evidenceStatus: "synthetic-fixtures",
        },
        parser: {
          createInitialState: (_safe, observation) => {
            receivedObservation = observation;
            return { state: {} };
          },
          applyEvent: (state: object) => ({ state }),
        },
      }),
    );

    registry.apply(context, event, {
      identity: context.identity,
      timestamp: event.timestamp,
      source: event.source,
      raw: { shouldNotArrive: true },
    });

    expect(receivedObservation).toBeUndefined();
  });

  it("passes raw observations to a verified parser without copying raw into safe context", () => {
    const secret = "raw-hidden-marker";
    const observation: ObservedEventEnvelope = {
      identity: context.identity,
      timestamp: 2,
      source: "xhr",
      endpoint: "https://boardgamearena.com/1/sample/sample/action.html",
      raw: { hiddenDeckOrder: [secret] },
      visibleAfter: { fields: { round: 2 } },
    };
    const store = new GenericContextStore();
    let parserRaw: unknown;
    const registry = new ModRegistry();
    registry.register(
      defineGameMod({
        manifest: {
          id: "sample",
          gameSlug: "sample",
          displayName: "Sample",
          version: "0.1.0",
          description: "Raw boundary fixture",
          evidenceStatus: "capture-verified",
        },
        parser: {
          requiresRawObservation: true,
          createInitialState: (_safe, rawObservation) => {
            parserRaw = rawObservation?.raw;
            return {
              state: { parsed: true },
              visibilityClaims: [
                {
                  key: "sample.round",
                  value: 2,
                  visibility: "public",
                  evidence: "verified-mod",
                },
              ],
            };
          },
          applyEvent: (state: { parsed: boolean }) => ({ state }),
        },
      }),
    );

    let safe = store.ingest(observation);
    const latest = safe.recentEvents.at(-1)!;
    const parsed = registry.apply(safe, latest, observation)!;
    safe = store.setVisibilityClaims(safe.identity, parsed.visibilityClaims)!;

    expect(parserRaw).toEqual({ hiddenDeckOrder: [secret] });
    expect(safe.safeState).toEqual({ "sample.round": 2 });
    expect(JSON.stringify(safe)).not.toContain(secret);
    expect(JSON.stringify(safe)).not.toContain("hiddenDeckOrder");
  });
});
