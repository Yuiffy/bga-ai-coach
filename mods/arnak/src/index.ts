import { defineGameMod, type ParserResult } from "@bga-ai-coach/mod-sdk";
import type {
  GenericEvent,
  GenericGameContext,
  VisibilityClaim,
} from "@bga-ai-coach/protocol";

export interface ArnakState {
  round?: number;
  activePlayerName?: string;
  recentActions: string[];
  evidence: "visible-text-only";
}

export const arnakMod = defineGameMod<ArnakState>({
  manifest: {
    id: "arnak",
    gameSlug: "arnak",
    displayName: "Lost Ruins of Arnak",
    version: "0.1.0",
    description: "Conservative Arnak rules and visible-text parser scaffold.",
    evidenceStatus: "synthetic-fixtures",
  },
  rules: {
    sources: [
      {
        id: "arnak-bga-gamehelp",
        gameSlug: "arnak",
        type: "bga-gamehelp",
        url: "https://boardgamearena.com/gamepanel?game=arnak",
        title: "Lost Ruins of Arnak - BGA Game Help",
      },
      {
        id: "arnak-bga-wiki",
        gameSlug: "arnak",
        type: "bga-wiki",
        url: "https://en.doc.boardgamearena.com/Gamehelparnak",
        title: "Lost Ruins of Arnak - BGA Wiki",
        language: "en",
      },
    ],
    terminology: {
      round: ["round", "轮", "回合轮"],
      activePlayer: ["active player", "current player", "当前玩家"],
    },
  },
  parser: {
    createInitialState: (context) => parseVisibleArnakState(context),
    applyEvent: (state, event, context) =>
      parseVisibleArnakState(context, state, event),
  },
  derived: {
    derive: (state) => [
      ...(state.round
        ? [
            {
              id: "round",
              label: "Round",
              value: String(state.round),
              ruleChunkIds: [],
            },
          ]
        : []),
      ...(state.activePlayerName
        ? [
            {
              id: "active-player",
              label: "Active player",
              value: state.activePlayerName,
              ruleChunkIds: [],
            },
          ]
        : []),
    ],
  },
});

function parseVisibleArnakState(
  context: GenericGameContext,
  previous?: ArnakState,
  event?: GenericEvent,
): ParserResult<ArnakState> {
  const text = context.visiblePage.text ?? "";
  const round = extractRound(text) ?? previous?.round;
  const activePlayerName =
    extractActivePlayer(text) ?? previous?.activePlayerName;
  const recentActions = [
    ...(previous?.recentActions ?? []),
    ...(event?.summary ? [event.summary] : []),
  ].slice(-12);
  const state: ArnakState = {
    ...(round ? { round } : {}),
    ...(activePlayerName ? { activePlayerName } : {}),
    recentActions,
    evidence: "visible-text-only",
  };
  const visibilityClaims: VisibilityClaim[] = [
    ...(round
      ? [
          {
            key: "arnak.round",
            value: round,
            visibility: "public" as const,
            evidence: "visible-dom" as const,
          },
        ]
      : []),
    ...(activePlayerName
      ? [
          {
            key: "arnak.activePlayerName",
            value: activePlayerName,
            visibility: "public" as const,
            evidence: "visible-dom" as const,
          },
        ]
      : []),
  ];
  return {
    state,
    visibilityClaims,
    unknownFields: Object.keys(context.visiblePage.fields ?? {}),
  };
}

function extractRound(text: string): number | undefined {
  const match = /(?:\bround\s*|第\s*)([1-5])(?:\s*(?:轮|回合))?/iu.exec(text);
  const round = Number(match?.[1]);
  return Number.isInteger(round) && round >= 1 && round <= 5
    ? round
    : undefined;
}

function extractActivePlayer(text: string): string | undefined {
  const match =
    /(?:active player|current player|当前玩家)\s*[:：]\s*([^\n|]{1,80})/iu.exec(
      text,
    );
  return match?.[1]?.trim();
}

export default arnakMod;
