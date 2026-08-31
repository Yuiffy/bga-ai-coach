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
});
