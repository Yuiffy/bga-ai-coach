import { describe, expect, it } from "vitest";

import type { GenericEvent, VisibilityClaim } from "@bga-ai-coach/protocol";

import { sanitizeForCoach, sanitizeVisibilityClaims } from "../src/index.js";

describe("generic coach sanitizer", () => {
  it("keeps only public or current-player claims with evidence", () => {
    const claims: VisibilityClaim[] = [
      { key: "round", value: 2, visibility: "public", evidence: "visible-dom" },
      {
        key: "myResources",
        value: { coins: 3 },
        visibility: "current-player",
        evidence: "verified-mod",
      },
      {
        key: "opponentHand",
        value: ["hidden-card"],
        visibility: "public",
        evidence: "verified-mod",
      },
      {
        key: "possibleDeckOrder",
        value: ["a", "b"],
        visibility: "unknown",
        evidence: "verified-mod",
      },
      {
        key: "serverSecret",
        value: "nope",
        visibility: "hidden",
        evidence: "verified-mod",
      },
    ];

    expect(sanitizeVisibilityClaims(claims)).toEqual({
      round: 2,
      myResources: { coins: 3 },
    });
  });

  it("never copies raw event payloads into recent context", () => {
    const event = {
      id: "event-1",
      timestamp: 123,
      source: "fetch",
      eventName: "table update",
      summary: "fetch: /table/update",
      raw: { hidden: "must not pass" },
    } as GenericEvent & { raw: unknown };

    const context = sanitizeForCoach({
      identity: { platform: "bga", gameSlug: "sample" },
      visiblePage: {
        title: "Visible table",
        fields: { round: 1, opponentHand: "not allowed by generic key filter" },
      },
      recentEvents: [event],
    });

    expect(context.recentEvents[0]).not.toHaveProperty("raw");
    expect(context.visiblePage.fields).toEqual({ round: 1 });
    expect(JSON.stringify(context)).not.toContain("must not pass");
  });

  it("bounds deeply nested or cyclic claim values", () => {
    const cycle: Record<string, unknown> = { visible: true };
    cycle.self = cycle;
    const safe = sanitizeVisibilityClaims([
      {
        key: "cycle",
        value: cycle,
        visibility: "public",
        evidence: "verified-mod",
      },
    ]);
    expect(safe).toEqual({ cycle: { visible: true } });
  });

  it("keeps only token-free BGA visual asset URLs", () => {
    const context = sanitizeForCoach({
      identity: { platform: "bga", gameSlug: "sample" },
      visiblePage: {
        visuals: [
          {
            key: "card-1",
            data: { typeArg: "104", authToken: "must-not-pass" },
            asset: {
              kind: "background",
              url: "https://x.boardgamearena.net/data/game/Cards.jpg?token=secret#card-1",
              sprite: { columns: 10, rows: 6, column: 5, row: 0 },
            },
          },
          {
            key: "external-card",
            asset: {
              kind: "image",
              url: "https://images.example.com/card.png?token=secret",
            },
          },
          {
            key: "lookalike-host",
            asset: {
              kind: "image",
              url: "https://boardgamearena.com.evil.example/card.png",
            },
          },
        ],
      },
      recentEvents: [],
    });

    expect(context.visiblePage.visuals).toEqual([
      {
        key: "card-1",
        data: { typeArg: "104" },
        asset: {
          kind: "background",
          url: "https://x.boardgamearena.net/data/game/Cards.jpg",
          sprite: { columns: 10, rows: 6, column: 5, row: 0 },
        },
      },
    ]);
    expect(JSON.stringify(context)).not.toContain("secret");
  });
});
