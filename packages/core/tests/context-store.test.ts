import { describe, expect, it } from "vitest";

import type { GameIdentity } from "@bga-ai-coach/protocol";

import { GenericContextStore } from "../src/index.js";

describe("Generic context store", () => {
  it("uses the richest visible context from the same game table", () => {
    const store = new GenericContextStore();
    const outerIdentity: GameIdentity = {
      platform: "bga",
      gameSlug: "yro",
      tableId: "908203492",
    };
    const frameIdentity: GameIdentity = {
      ...outerIdentity,
      playerId: "88512463",
    };

    store.ingest({
      identity: frameIdentity,
      timestamp: 1,
      source: "initial",
      visibleAfter: {
        title: "Game result: godzengqi wins",
        text: "Final score: godzengqi 41, daiFish 34. The game ended with nine adventurers in the grid.",
        fields: { winner: "godzengqi", finalScore: "41-34" },
      },
    });
    store.ingest({
      identity: outerIdentity,
      timestamp: 2,
      source: "initial",
      visibleAfter: {
        title: "YRO",
        text: "daiFish 100% 4665 XP",
      },
    });

    expect(store.get(outerIdentity)?.visiblePage.text).toContain("4665 XP");
    expect(store.getForTable(outerIdentity)?.visiblePage).toMatchObject({
      fields: { winner: "godzengqi", finalScore: "41-34" },
    });
  });

  it("keeps player-specific table contexts isolated when a player is known", () => {
    const store = new GenericContextStore();
    const base = { platform: "bga" as const, gameSlug: "sample", tableId: "42" };
    store.ingest({
      identity: { ...base, playerId: "one" },
      timestamp: 1,
      source: "initial",
      visibleAfter: { text: "player one visible board" },
    });
    store.ingest({
      identity: { ...base, playerId: "two" },
      timestamp: 2,
      source: "initial",
      visibleAfter: { text: "player two visible board with much more detail" },
    });

    expect(
      store.getForTable({ ...base, playerId: "one" })?.visiblePage.text,
    ).toBe("player one visible board");
  });
});
