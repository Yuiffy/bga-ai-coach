import { describe, expect, it } from "vitest";

import { isGameObservationEndpoint } from "../src/observation-policy.js";

describe("raw Mod observation policy", () => {
  it("accepts only BGA game-action and notification endpoints", () => {
    expect(
      isGameObservationEndpoint(
        "https://boardgamearena.com/14/yro/yro/notificationHistory.html",
        "yro",
      ),
    ).toBe(true);
    expect(
      isGameObservationEndpoint(
        "https://studio.boardgamearena.com/14/yro/yro/recruitCards.html",
        "yro",
      ),
    ).toBe(true);
    expect(
      isGameObservationEndpoint(
        "https://x.boardgamearena.net/table/table/notificationHistory.html",
        "yro",
      ),
    ).toBe(true);
  });

  it("rejects chat, table metadata, analytics, other games, and lookalike hosts", () => {
    const rejected = [
      "https://boardgamearena.com/table/table/chatHistory.html",
      "https://boardgamearena.com/table/table/tableinfos.html",
      "https://www.google-analytics.com/g/collect",
      "https://boardgamearena.com/14/arnak/arnak/playCard.html",
      "https://boardgamearena.com/14/arnak/arnak/notificationHistory.html",
      "https://boardgamearena.com.evil.example/14/yro/yro/playCard.html",
      "http://boardgamearena.com/14/yro/yro/playCard.html",
    ];

    for (const endpoint of rejected)
      expect(isGameObservationEndpoint(endpoint, "yro")).toBe(false);
  });
});
