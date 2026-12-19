import { describe, expect, it } from "vitest";

import type { GenericGameContext } from "@bga-ai-coach/protocol";

import fixture from "./fixtures/visible-round.json";
import { arnakMod } from "../src/index.js";

describe("Arnak fixture parser", () => {
  it("extracts only explicit visible labels and marks unverified fields unknown", () => {
    expect(fixture.provenance).toBe("synthetic");
    const result = arnakMod.parser!.createInitialState(
      fixture.context as GenericGameContext,
    );

    expect(result.state).toMatchObject({
      round: 2,
      activePlayerName: "Ada",
      evidence: "visible-text-only",
    });
    expect(result.visibilityClaims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "arnak.round", visibility: "public" }),
        expect.objectContaining({
          key: "arnak.activePlayerName",
          visibility: "public",
        }),
      ]),
    );
    expect(result.unknownFields).toEqual(["unverified-resource-widget"]);
    expect(JSON.stringify(result.state)).not.toContain(
      "unverified-resource-widget",
    );
  });

  it("does not guess resources, cards, or tracks from unlabeled text", () => {
    const context: GenericGameContext = {
      identity: { platform: "bga", gameSlug: "arnak" },
      visiblePage: { text: "3 2 1 mysterious widgets" },
      recentEvents: [],
    };
    expect(arnakMod.parser!.createInitialState(context).state).toEqual({
      recentActions: [],
      evidence: "visible-text-only",
    });
  });

  it.each([
    "Round 20",
    "Round 2.5",
    "第 20 轮",
    "Ada passed during Round 2",
    "Round 2 setup",
    "Round 2 Active player: Ada Choose an action",
    "Recent action: Current player: Ada",
    "Round 2 | Round 3",
    "Active player: Ada | Current player: Bo",
  ])("does not turn ambiguous page text into public facts: %s", (text) => {
    const context: GenericGameContext = {
      identity: { platform: "bga", gameSlug: "arnak" },
      visiblePage: { text },
      recentEvents: [],
    };
    const result = arnakMod.parser!.createInitialState(context);
    expect(result.visibilityClaims).toEqual([]);
    expect(arnakMod.derived!.derive(result.state, context)).toEqual([]);
  });

  it("accepts distinct localized labels without inferring unrecognized widgets", () => {
    const context: GenericGameContext = {
      identity: { platform: "bga", gameSlug: "arnak", locale: "zh-CN" },
      visiblePage: {
        text: "第 3 轮 | 当前玩家：小 小\nRound: 3",
        fields: { roundCounter: 4 },
      },
      recentEvents: [],
    };
    const result = arnakMod.parser!.createInitialState(context);
    expect(result.state).toMatchObject({ round: 3, activePlayerName: "小 小" });
    expect(result.unknownFields).toEqual(["roundCounter"]);
  });

  it("keeps event history but does not reassert a player or round no longer visible", () => {
    const context = fixture.context as GenericGameContext;
    const before = arnakMod.parser!.createInitialState(context);
    const afterContext = { ...context, visiblePage: { text: "Loading…" } };
    const after = arnakMod.parser!.applyEvent!(
      before.state,
      { id: "e1", timestamp: 1, source: "dom", summary: "Table refreshed" },
      afterContext,
    );

    expect(after.state).toEqual({
      recentActions: ["Table refreshed"],
      evidence: "visible-text-only",
    });
    expect(after.visibilityClaims).toEqual([]);
    expect(arnakMod.derived!.derive(after.state, afterContext)).toEqual([]);
  });
});
