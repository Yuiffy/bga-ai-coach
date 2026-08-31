import { describe, expect, it } from "vitest";

import { defineGameMod } from "@bga-ai-coach/mod-sdk";
import type { GenericEvent, GenericGameContext } from "@bga-ai-coach/protocol";

import { ModRegistry } from "../src/index.js";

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
});
