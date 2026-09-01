import { describe, expect, it } from "vitest";

import type {
  GenericEvent,
  GenericGameContext,
  ObservedEventEnvelope,
} from "@bga-ai-coach/protocol";

import fixture from "./fixtures/redacted-capture.json";
import { yroMod } from "../src/index.js";

const context = fixture.context as GenericGameContext;

function observation(
  raw: unknown,
  id: string,
  source: ObservedEventEnvelope["source"] = "initial",
): ObservedEventEnvelope {
  return {
    id,
    identity: context.identity,
    timestamp: 1,
    source,
    raw,
    visibleAfter: context.visiblePage,
  };
}

describe("YRO capture parser", () => {
  it("joins verified game data, visible sprite crops, and current-player cards", () => {
    expect(fixture.provenance).toBe("capture-verified-redacted");
    const result = yroMod.parser!.createInitialState(
      context,
      observation(fixture.initialRaw, "initial"),
    );

    expect(result.state.players).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Alice", score: 34, power: 18 }),
        expect.objectContaining({ name: "Bob", score: 41, power: 25 }),
      ]),
    );
    expect(result.state.currentPlayerHand).toEqual([
      expect.objectContaining({
        id: 9,
        typeId: 102,
        name: "Cat Spy",
        visual: expect.objectContaining({
          sprite: { columns: 10, rows: 6, column: 3, row: 0 },
        }),
      }),
    ]);
    expect(result.state.tableau).toEqual([
      expect.objectContaining({ id: 45, name: "Strategist", ownerId: "2" }),
    ]);
    expect(result.state.cardDefinitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          typeId: 104,
          name: "Rabbit Moon Priestess",
          effects: [
            { phase: 3002, text: "1 Magic" },
            { phase: 3006, text: "1 VP per Magic level" },
          ],
          sprite: { columns: 10, rows: 6, column: 5, row: 0 },
        }),
      ]),
    );
    expect(JSON.stringify(result.state)).not.toContain("999");
    expect(result.visibilityClaims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "yro.tableau", visibility: "public" }),
        expect.objectContaining({
          key: "yro.currentPlayerHand",
          visibility: "current-player",
        }),
      ]),
    );
  });

  it("reconstructs public tableau cards and positions from visible slot metadata", () => {
    const visibleContext: GenericGameContext = {
      ...context,
      visiblePage: {
        ...context.visiblePage,
        visuals: [
          ...(context.visiblePage.visuals ?? []).map((visual) =>
            visual.id === "yroCard-9-front"
              ? {
                  ...visual,
                  containerId: "playerTableau_1",
                  data: { slotId: "2_1" },
                }
              : visual,
          ),
          {
            key: "yroCard-73-front",
            id: "yroCard-73-front",
            containerId: "playerTableau_2",
            data: { slotId: "0_1" },
            asset: {
              kind: "background",
              url: "https://x.boardgamearena.net/data/themereleases/current/games/yro/version/img/Cards.jpg",
              sprite: { columns: 10, rows: 6, column: 8, row: 1 },
            },
          },
        ],
      },
    };
    const result = yroMod.parser!.createInitialState(
      visibleContext,
      observation(fixture.initialRaw, "visible-tableau"),
    );

    expect(result.state.currentPlayerHand).toEqual([]);
    expect(result.state.tableau).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 9,
          typeId: 102,
          name: "Cat Spy",
          ownerId: "1",
          zone: "playerTableau",
          position: { row: 1, column: 2 },
        }),
        expect.objectContaining({
          id: 73,
          typeId: 117,
          name: "Strategist",
          ownerId: "2",
          zone: "playerTableau",
          position: { row: 1, column: 0 },
        }),
      ]),
    );
  });

  it("translates operation history, builds a score ledger, and deduplicates replayed packets", () => {
    const initial = yroMod.parser!.createInitialState(
      context,
      observation(fixture.initialRaw, "initial"),
    ).state;
    const genericEvent: GenericEvent = {
      id: "history-1",
      timestamp: 2,
      source: "xhr",
      endpoint:
        "https://boardgamearena.com/14/yro/yro/notificationHistory.html",
    };
    const raw = JSON.stringify(fixture.historyRaw);
    const first = yroMod.parser!.applyEvent(
      initial,
      genericEvent,
      context,
      observation(raw, "history-1", "xhr"),
    );
    const second = yroMod.parser!.applyEvent(
      first.state,
      { ...genericEvent, id: "history-2", timestamp: 3 },
      context,
      observation(raw, "history-2", "xhr"),
    );

    expect(first.state.tableau).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 14, name: "Rabbit Moon Priestess" }),
      ]),
    );
    expect(first.state.currentPlayerHand).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 15, name: "Rabbit Moon Priestess" }),
      ]),
    );
    expect(first.state.scoreEvents).toHaveLength(2);
    expect(
      first.state.scoreEvents.reduce((total, event) => total + event.points, 0),
    ).toBe(7);
    expect(first.state.recentActions).toEqual(
      expect.arrayContaining([
        "Alice entered Combat with 18 Power.",
        "Alice gained 3 VP from Rabbit Moon Priestess.",
      ]),
    );
    expect(first.eventSummaries?.[0]).toMatch(/Alice recruited/);
    expect(second.state.scoreEvents).toHaveLength(2);
    expect(second.state.tableau.filter((card) => card.id === 14)).toHaveLength(
      1,
    );
  });

  it("trusts the verified private hand container but denies unattributed draw notifications", () => {
    const anonymousContext: GenericGameContext = {
      ...context,
      identity: { ...context.identity, playerId: undefined },
    };
    delete anonymousContext.identity.playerId;
    const initial = yroMod.parser!.createInitialState(anonymousContext, {
      ...observation(fixture.initialRaw, "anonymous-initial"),
      identity: anonymousContext.identity,
    });
    const afterOpponentDraw = yroMod.parser!.applyEvent(
      initial.state,
      {
        id: "anonymous-draw",
        timestamp: 2,
        source: "notification",
      },
      anonymousContext,
      {
        id: "anonymous-draw",
        identity: anonymousContext.identity,
        timestamp: 2,
        source: "notification",
        raw: {
          type: "drawCards",
          args: {
            player_id: 2,
            player_name: "Bob",
            cardObjList: [
              {
                id: 999,
                type_arg: 104,
                name: "Opponent card",
                player: 2,
                location: "playerHand",
              },
            ],
          },
        },
      },
    );

    expect(initial.state.currentPlayerHand).toEqual([
      expect.objectContaining({ id: 9, name: "Cat Spy" }),
    ]);
    expect(initial.visibilityClaims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "yro.currentPlayerHand",
          visibility: "current-player",
        }),
      ]),
    );
    expect(afterOpponentDraw.state.currentPlayerHand).toEqual(
      initial.state.currentPlayerHand,
    );
    expect(JSON.stringify(afterOpponentDraw.state)).not.toContain(
      "Opponent card",
    );
  });

  it("infers the current player from a private channel and applies only channel-safe hand changes", () => {
    const anonymousContext: GenericGameContext = {
      ...context,
      identity: { ...context.identity, playerId: undefined },
    };
    delete anonymousContext.identity.playerId;
    const initial = yroMod.parser!.createInitialState(anonymousContext, {
      ...observation({}, "channel-inference-initial"),
      identity: anonymousContext.identity,
    });
    const afterPrivateDraw = yroMod.parser!.applyEvent(
      initial.state,
      {
        id: "private-draw",
        timestamp: 2,
        source: "notification",
      },
      anonymousContext,
      {
        id: "private-draw",
        identity: anonymousContext.identity,
        timestamp: 2,
        source: "notification",
        raw: {
          channel: "/player/p2",
          uid: "private-draw-uid",
          type: "drawCards",
          args: {
            player_id: 2,
            player_name: "Bob",
            cardObjList: [
              {
                id: 20,
                type_arg: 104,
                name: "Own private card",
                player: 2,
                location: "playerHand",
              },
            ],
          },
        },
      },
    );
    const afterPublicChanges = yroMod.parser!.applyEvent(
      afterPrivateDraw.state,
      {
        id: "public-hand-changes",
        timestamp: 3,
        source: "notification",
      },
      anonymousContext,
      {
        id: "public-hand-changes",
        identity: anonymousContext.identity,
        timestamp: 3,
        source: "notification",
        raw: {
          notifications: [
            {
              channel: "/table/t10",
              uid: "public-draw-uid",
              type: "drawCards",
              args: {
                player_id: 2,
                player_name: "Bob",
                cardObjList: [
                  {
                    id: 21,
                    type_arg: 105,
                    name: "Public draw payload",
                    player: 2,
                    location: "playerHand",
                  },
                ],
              },
            },
            {
              channel: "/table/t10",
              uid: "public-discard-uid",
              type: "discardCards",
              args: {
                player_id: 2,
                player_name: "Bob",
                cardObjList: [
                  {
                    id: 20,
                    type_arg: 104,
                    name: "Own private card",
                    player: 2,
                    location: "discard",
                  },
                ],
              },
            },
            {
              channel: "/table/t10",
              uid: "opponent-discard-uid",
              type: "discardCards",
              args: {
                player_id: 1,
                player_name: "Alice",
                cardObjList: [
                  {
                    id: 999,
                    type_arg: 106,
                    name: "Opponent card",
                    player: 1,
                    location: "discard",
                  },
                ],
              },
            },
          ],
        },
      },
    );

    expect(afterPrivateDraw.state.currentPlayerId).toBe("2");
    expect(afterPrivateDraw.state.currentPlayerHand).toEqual([
      expect.objectContaining({ id: 20, name: "Own private card" }),
    ]);
    expect(afterPublicChanges.state.currentPlayerHand).toEqual([]);
    expect(JSON.stringify(afterPublicChanges.state)).not.toContain(
      "Public draw payload",
    );
    expect(JSON.stringify(afterPublicChanges.state)).not.toContain(
      "Opponent card",
    );
    expect(afterPublicChanges.state.recentActions.join(" ")).not.toContain(
      "Own private card",
    );
  });
});
