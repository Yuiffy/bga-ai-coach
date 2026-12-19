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
  const segments = text.split(/[\r\n|]+/u).map((section) => section.trim());
  const round = extractRound(segments);
  const activePlayerName = extractActivePlayer(segments);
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

function onlyUnambiguous<T>(candidates: T[]): T | undefined {
  const distinct = [...new Set(candidates)];
  return distinct.length === 1 ? distinct[0] : undefined;
}

function extractRound(segments: string[]): number | undefined {
  return onlyUnambiguous(
    segments.flatMap((segment) => {
      const match =
        /^(?:Round\s*[:：]?\s*([1-5])|第\s*([1-5])\s*(?:轮|輪|回合))$/iu.exec(
          segment,
        );
      return match ? [Number(match[1] ?? match[2])] : [];
    }),
  );
}

function extractActivePlayer(segments: string[]): string | undefined {
  return onlyUnambiguous(
    segments.flatMap((segment) => {
      const match =
        /^(?:active player|current player|当前玩家|當前玩家)\s*[:：]\s*(.{1,80})$/iu.exec(
          segment,
        );
      const name = match?.[1]?.trim();
      return name && name !== "-" && name !== "—" ? [name] : [];
    }),
  );
}

export default arnakMod;
