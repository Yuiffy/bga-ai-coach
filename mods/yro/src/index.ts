import { defineGameMod, type ParserResult } from "@bga-ai-coach/mod-sdk";
import type {
  GenericEvent,
  GenericGameContext,
  ObservedEventEnvelope,
  VisibilityClaim,
  VisibleSpriteCrop,
  VisibleVisualElement,
} from "@bga-ai-coach/protocol";

type JsonRecord = Record<string, unknown>;

export interface YroCardEffect {
  phase: number;
  text: string;
}

export interface YroCardDefinition {
  typeId: number;
  name: string;
  cost?: number;
  power?: number;
  faction?: number;
  profession?: number;
  effects?: YroCardEffect[];
  sprite?: VisibleSpriteCrop;
}

export interface YroCardState {
  id: number;
  typeId: number;
  name: string;
  cost?: number;
  power?: number;
  ownerId?: string;
  zone?: string;
  position?: { row: number; column: number };
  visual?: {
    assetUrl: string;
    sprite?: VisibleSpriteCrop;
    elementId?: string;
    containerId?: string;
  };
}

export interface YroPlayerState {
  id: string;
  name?: string;
  score?: number;
  money?: number;
  power?: number;
  magic?: number;
  magicLevel?: number;
  technology?: number;
  technologyLevel?: number;
}

export interface YroScoreEvent {
  notificationId: string;
  playerId: string;
  playerName?: string;
  points: number;
  category: "combat" | "card" | "end-game-money" | "quest" | "other";
  cardName?: string;
  description: string;
}

export interface YroState {
  currentPlayerId?: string;
  players: YroPlayerState[];
  tableau: YroCardState[];
  currentPlayerHand: YroCardState[];
  cardDefinitions: YroCardDefinition[];
  scoreEvents: YroScoreEvent[];
  recentActions: string[];
  processedNotificationIds: string[];
  phase?: string;
  evidence:
    "verified-raw-and-visible-dom" | "verified-raw" | "visible-dom-only";
}

interface YroNotification {
  key: string;
  uid?: string;
  channel?: string;
  type: string;
  log?: string;
  args: JsonRecord;
}

const KNOWN_GAME_DATA_FIELDS = new Set([
  "players",
  "_playersUIData",
  "_isDeckEmpty",
  "_deckSize",
  "_discardPile",
  "_cardCollection",
  "_questVariant",
  "_questCollection",
  "_questBoard",
  "_playerHand",
  "_recruitedCards",
  "deckSize",
  "automaPower",
  "gamestate",
  "tablespeed",
  "game_result_neutralized",
  "neutralized_player_id",
  "playerorder",
  "gamestates",
  "notifications",
]);

const FACTION_NAMES: Record<number, string> = {
  1001: "Sunrise Islands",
  1002: "Wooden Conclave",
  1003: "Wandering Market",
  1004: "Mining Company",
  1005: "Floating City",
  1006: "Order of the Dragon Knights",
};

const PROFESSION_NAMES: Record<number, string> = {
  2001: "Warrior",
  2002: "Merchant",
  2003: "Technician",
  2004: "Explorer",
  2005: "Wizard",
  2006: "Leader",
};

export const yroMod = defineGameMod<YroState>({
  manifest: {
    id: "yro",
    gameSlug: "yro",
    displayName: "YRO",
    version: "0.1.2",
    description:
      "Verified YRO state, card atlas, operation log, and score parser.",
    evidenceStatus: "capture-verified",
  },
  rules: {
    sources: [
      {
        id: "yro-official-rulebook",
        gameSlug: "yro",
        type: "official-pdf",
        url: "https://boardgamegeek.com/filepage/283886/yro-rulebook",
        title: "YRO Official English Rulebook",
        language: "en",
      },
      {
        id: "yro-bga-gamehelp",
        gameSlug: "yro",
        type: "bga-gamehelp",
        url: "https://boardgamearena.com/gamepanel?game=yro",
        title: "YRO - BGA Game Help",
      },
      {
        id: "yro-bga-wiki",
        gameSlug: "yro",
        type: "bga-wiki",
        url: "https://en.doc.boardgamearena.com/Gamehelpyro",
        title: "YRO - BGA Wiki",
        language: "en",
      },
    ],
    terminology: {
      adventurer: ["card", "adventurer", "冒险者", "卡牌"],
      tableau: ["tableau", "player board", "场上", "阵列"],
      frontline: ["frontline", "front row", "最前方", "前排"],
      combat: ["combat", "power", "战斗", "战力"],
    },
  },
  parser: {
    requiresRawObservation: true,
    createInitialState: (context, observation) =>
      parseYroObservation(context, undefined, undefined, observation),
    applyEvent: (state, event, context, observation) =>
      parseYroObservation(context, state, event, observation),
  },
  derived: {
    derive: (state) => [
      ...state.players.map((player) => ({
        id: `player-${player.id}`,
        label: player.name ?? `Player ${player.id}`,
        value: [
          player.score === undefined ? undefined : `${player.score} VP`,
          player.power === undefined ? undefined : `${player.power} Power`,
          `${state.tableau.filter((card) => card.ownerId === player.id).length} cards`,
        ]
          .filter(Boolean)
          .join(", "),
      })),
      ...(state.scoreEvents.length
        ? [
            {
              id: "score-ledger",
              label: "Verified score events",
              value: `${state.scoreEvents.length} translated operations`,
            },
          ]
        : []),
    ],
  },
});

function parseYroObservation(
  context: GenericGameContext,
  previous?: YroState,
  event?: GenericEvent,
  observation?: ObservedEventEnvelope,
): ParserResult<YroState> {
  const state = cloneState(previous);
  const raw = parseJsonValue(observation?.raw);
  const gameData = findGameData(raw);
  const unknownFields: string[] = [];

  if (gameData) {
    applyGameData(state, gameData, context);
    unknownFields.push(
      ...Object.keys(gameData).filter(
        (key) => !KNOWN_GAME_DATA_FIELDS.has(key),
      ),
    );
  }

  const notifications = extractNotifications(raw);
  updateCurrentPlayerId(state, context, notifications);
  const processed = new Set(state.processedNotificationIds);
  const newSummaries: string[] = [];
  for (const notification of notifications) {
    if (processed.has(notification.key)) continue;
    processed.add(notification.key);
    const summary = applyNotification(state, notification, context);
    if (summary) newSummaries.push(summary);
  }
  state.processedNotificationIds = [...processed].slice(-2_000);
  state.recentActions = [
    ...state.recentActions,
    ...newSummaries,
    ...(!newSummaries.length && event?.summary ? [event.summary] : []),
  ].slice(-30);
  applyVisibleTableauEvidence(state, context);
  state.tableau = state.tableau.map((card) => addVisualEvidence(card, context));
  state.currentPlayerHand = state.currentPlayerHand.map((card) =>
    addVisualEvidence(card, context),
  );
  state.evidence = raw
    ? context.visiblePage.visuals?.length
      ? "verified-raw-and-visible-dom"
      : "verified-raw"
    : context.visiblePage.visuals?.length
      ? "visible-dom-only"
      : state.evidence;

  return {
    state,
    visibilityClaims: visibilityClaims(state),
    unknownFields: [...new Set(unknownFields)].slice(0, 100),
    eventSummaries: summarizeParsedEvent(newSummaries, observation),
  };
}

function cloneState(previous?: YroState): YroState {
  if (!previous)
    return {
      players: [],
      tableau: [],
      currentPlayerHand: [],
      cardDefinitions: [],
      scoreEvents: [],
      recentActions: [],
      processedNotificationIds: [],
      evidence: "visible-dom-only",
    };
  return {
    ...previous,
    players: previous.players.map((player) => ({ ...player })),
    tableau: previous.tableau.map((card) => ({ ...card })),
    currentPlayerHand: previous.currentPlayerHand.map((card) => ({ ...card })),
    cardDefinitions: previous.cardDefinitions.map((definition) => ({
      ...definition,
      effects: definition.effects?.map((effect) => ({ ...effect })),
      ...(definition.sprite ? { sprite: { ...definition.sprite } } : {}),
    })),
    scoreEvents: previous.scoreEvents.map((score) => ({ ...score })),
    recentActions: [...previous.recentActions],
    processedNotificationIds: [...previous.processedNotificationIds],
  };
}

function applyGameData(
  state: YroState,
  gameData: JsonRecord,
  context: GenericGameContext,
): void {
  const players = asRecord(gameData.players);
  for (const [id, value] of Object.entries(players ?? {})) {
    const player = asRecord(value);
    if (!player) continue;
    upsertPlayer(state, {
      id,
      ...stringField(player, "name"),
      ...numberFields(player, [
        "score",
        "money",
        "power",
        "magic",
        "magicLevel",
        "technology",
        "technologyLevel",
      ]),
    });
  }

  const collection = asRecord(gameData._cardCollection);
  for (const [typeId, value] of Object.entries(collection ?? {})) {
    const item = asRecord(value);
    const numericTypeId = numberValue(typeId);
    if (!item || numericTypeId === undefined) continue;
    const name = stringValue(item.name);
    if (!name) continue;
    const sprite = spriteForType(numericTypeId);
    upsertDefinition(state, {
      typeId: numericTypeId,
      name,
      ...optionalNumber(item, "cost"),
      ...optionalNumber(item, "power"),
      ...optionalNumber(item, "faction"),
      ...optionalNumber(item, "profession"),
      ...cardEffects(item.effects),
      ...(sprite ? { sprite } : {}),
    });
  }

  for (const card of cardsFromCollection(gameData._playerHand, state)) {
    if (!state.currentPlayerId && card.ownerId)
      state.currentPlayerId = card.ownerId;
    upsertCard(state.currentPlayerHand, card);
  }
  for (const card of cardsFromCollection(gameData._recruitedCards, state)) {
    if (card.position) upsertCard(state.tableau, card);
    else if (isCurrentPlayerCard(card, state, context))
      upsertCard(state.currentPlayerHand, card);
  }

  const playersUi = asRecord(gameData._playersUIData);
  for (const [playerId, value] of Object.entries(playersUi ?? {})) {
    const game = asRecord(asRecord(value)?.game);
    for (const card of cardsFromCollection(game?.tableauCards, state)) {
      upsertCard(state.tableau, { ...card, ownerId: playerId });
    }
  }
  const gameState = asRecord(gameData.gamestate);
  const phase =
    stringValue(gameState?.name) ?? numberValue(gameState?.id)?.toString();
  if (phase) state.phase = phase;
}

function applyNotification(
  state: YroState,
  notification: YroNotification,
  context: GenericGameContext,
): string | undefined {
  const { args, type } = notification;
  const playerId = playerIdFrom(args);
  const playerName = stringValue(args.player_name);
  if (playerId)
    upsertPlayer(state, {
      id: playerId,
      ...(playerName ? { name: playerName } : {}),
    });

  const cardDetailsVisible = notificationCardDetailsVisible(
    notification,
    playerId,
    state.currentPlayerId ?? context.identity.playerId,
  );
  const cards = cardDetailsVisible ? cardsFromNotification(args, state) : [];
  if (type === "allRecruitCards") {
    for (const card of cards) upsertCard(state.tableau, card);
  } else if (type === "recruitCards") {
    removeCards(
      state.currentPlayerHand,
      cards.map((card) => card.id),
    );
  } else if (type === "discardCards") {
    removeCards(
      state.currentPlayerHand,
      cards.map((card) => card.id),
    );
  } else if (type === "drawCards") {
    for (const card of cards) upsertCard(state.currentPlayerHand, card);
  } else if (type === "placeRecruitedCard") {
    const card = cards[0];
    const slot = asRecord(args.slot);
    if (card && slot) {
      const row = numberValue(slot.row);
      const column = numberValue(slot.col);
      if (row !== undefined && column !== undefined)
        upsertCard(state.tableau, { ...card, position: { row, column } });
    }
  } else if (type === "stepBack_placeAdventurer") {
    removeCards(
      state.tableau,
      cards.map((card) => card.id),
    );
  }

  if (type === "setPlayerCounter" && playerId) {
    const name = stringValue(args.name);
    const value = numberValue(args.value);
    if (name && value !== undefined)
      updatePlayerCounter(state, playerId, name, value);
  }
  if (type === "combatValue" && playerId) {
    const power = numberValue(args.power);
    if (power !== undefined)
      updatePlayerCounter(state, playerId, "power", power);
  }

  const summary = translateNotification(notification, cardDetailsVisible);
  const score = scoreEvent(notification, summary);
  if (
    score &&
    !state.scoreEvents.some(
      (item) => item.notificationId === score.notificationId,
    )
  )
    state.scoreEvents.push(score);

  return summary;
}

function translateNotification(
  notification: YroNotification,
  cardDetailsVisible = false,
): string | undefined {
  const { args, type } = notification;
  const player = stringValue(args.player_name) ?? "A player";
  const names =
    cardDetailsVisible && type !== "drawCards" && type !== "discardCards"
      ? cardsFromArgs(args)
          .map((card) => stringValue(card.name))
          .filter((name): name is string => Boolean(name))
      : [];
  const qty = numberValue(args.qty) ?? numberValue(args.nb);
  const cardName = stringValue(args.cardName) ?? names[0];

  switch (type) {
    case "discardCards":
      return `${player} discarded ${qty ?? names.length} adventurer(s)${nameList(names)}.`;
    case "drawCards":
      return `${player} drew ${qty ?? names.length} adventurer(s)${nameList(names)}.`;
    case "recruitCards":
    case "allRecruitCards":
      return `${player} recruited ${qty ?? names.length} adventurer(s)${nameList(names)}${numberValue(args.cost) === undefined ? "" : ` for ${numberValue(args.cost)} Money`}.`;
    case "placeRecruitedCard":
      return `${player} placed ${cardName ?? "an adventurer"} in their tableau.`;
    case "combatValue":
      return `${player} entered Combat with ${numberValue(args.power) ?? "unknown"} Power.`;
    case "gainVpCombat":
      return `${player} gained ${qty ?? 0} VP in Combat.`;
    case "gainMoneyIncome":
      return `${player} gained ${qty ?? 0} Money in Income.`;
    case "gainVpEndGameMoney":
      return `${player} gained ${qty ?? 0} VP from end-game Money conversion.`;
    case "gainResource":
      return `${player} gained ${qty ?? 0} ${resourceName(notification.log)}${cardName ? ` from ${cardName}` : ""}.`;
    case "linkFaction": {
      const id = numberValue(args.factionName);
      return `${player} completed a ${id ? (FACTION_NAMES[id] ?? `faction ${id}`) : "faction"} link.`;
    }
    case "linkProfession": {
      const id = numberValue(args.professionName);
      return `${player} completed a ${id ? (PROFESSION_NAMES[id] ?? `profession ${id}`) : "profession"} link.`;
    }
    case "gameEndTriggered":
      return `${player} triggered the end of the game.`;
    case "questCompleted":
      return `${player} completed a quest.`;
    case "deckAutoReshuffle":
      return "The discard pile was reshuffled into the deck.";
    case "simpleNote":
    case "simpleNode":
      return cleanLog(notification.log);
    default:
      return cleanLog(notification.log);
  }
}

function scoreEvent(
  notification: YroNotification,
  description?: string,
): YroScoreEvent | undefined {
  const points = numberValue(notification.args.qty);
  const playerId = playerIdFrom(notification.args);
  if (points === undefined || !playerId) return undefined;
  let category: YroScoreEvent["category"] | undefined;
  if (notification.type === "gainVpCombat") category = "combat";
  else if (notification.type === "gainVpEndGameMoney")
    category = "end-game-money";
  else if (notification.type === "questCompleted") category = "quest";
  else if (
    notification.type === "gainResource" &&
    resourceName(notification.log) === "VP"
  )
    category = stringValue(notification.args.cardName) ? "card" : "other";
  if (!category) return undefined;
  const playerName = stringValue(notification.args.player_name);
  const cardName = stringValue(notification.args.cardName);
  return {
    notificationId: notification.key,
    playerId,
    ...(playerName ? { playerName } : {}),
    points,
    category,
    ...(cardName ? { cardName } : {}),
    description:
      description ?? `${playerName ?? playerId} gained ${points} VP.`,
  };
}

function visibilityClaims(state: YroState): VisibilityClaim[] {
  const usedTypes = new Set([
    ...state.tableau.map((card) => card.typeId),
    ...state.currentPlayerHand.map((card) => card.typeId),
  ]);
  const claims: VisibilityClaim[] = [
    verifiedClaim("yro.players", state.players, "public"),
    verifiedClaim("yro.tableau", state.tableau, "public"),
    verifiedClaim(
      "yro.cardDefinitions",
      state.cardDefinitions.filter((definition) =>
        usedTypes.has(definition.typeId),
      ),
      "public",
    ),
    verifiedClaim("yro.scoreBreakdown", scoreBreakdown(state), "public"),
    verifiedClaim("yro.recentActions", state.recentActions, "public"),
    verifiedClaim("yro.evidence", state.evidence, "public"),
  ];
  if (state.currentPlayerHand.length)
    claims.push(
      verifiedClaim(
        "yro.currentPlayerHand",
        state.currentPlayerHand,
        "current-player",
      ),
    );
  if (state.phase)
    claims.push(verifiedClaim("yro.phase", state.phase, "public"));
  return claims;
}

function verifiedClaim(
  key: string,
  value: unknown,
  visibility: "public" | "current-player",
): VisibilityClaim {
  return { key, value, visibility, evidence: "verified-mod" };
}

function scoreBreakdown(state: YroState) {
  return state.players.map((player) => {
    const events = state.scoreEvents.filter(
      (event) => event.playerId === player.id,
    );
    const byCategory: Record<string, number> = {};
    for (const event of events)
      byCategory[event.category] =
        (byCategory[event.category] ?? 0) + event.points;
    return {
      playerId: player.id,
      ...(player.name ? { playerName: player.name } : {}),
      ...(player.score === undefined ? {} : { displayedScore: player.score }),
      translatedTotal: events.reduce((total, event) => total + event.points, 0),
      byCategory,
      events,
    };
  });
}

function applyGameDataCardDefinition(
  state: YroState,
  card: YroCardState,
): void {
  const sprite = spriteForType(card.typeId);
  upsertDefinition(state, {
    typeId: card.typeId,
    name: card.name,
    ...(card.cost === undefined ? {} : { cost: card.cost }),
    ...(card.power === undefined ? {} : { power: card.power }),
    ...(sprite ? { sprite } : {}),
  });
}

function cardsFromCollection(value: unknown, state: YroState): YroCardState[] {
  const source = Array.isArray(value)
    ? value
    : Object.values(asRecord(value) ?? {});
  const result: YroCardState[] = [];
  for (const item of source) {
    const card = toCard(item);
    if (!card) continue;
    applyGameDataCardDefinition(state, card);
    result.push(card);
  }
  return result;
}

function cardsFromNotification(
  args: JsonRecord,
  state: YroState,
): YroCardState[] {
  const result: YroCardState[] = [];
  for (const item of cardsFromArgs(args)) {
    const card = toCard(item);
    if (!card) continue;
    applyGameDataCardDefinition(state, card);
    if (!result.some((candidate) => candidate.id === card.id))
      result.push(card);
  }
  return result;
}

function cardsFromArgs(args: JsonRecord): JsonRecord[] {
  const values: JsonRecord[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 5 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 200)) visit(item, depth + 1);
      return;
    }
    const record = value as JsonRecord;
    if (
      numberValue(record.id) !== undefined &&
      numberValue(record.type_arg) !== undefined &&
      stringValue(record.name)
    ) {
      values.push(record);
      return;
    }
    for (const [key, item] of Object.entries(record)) {
      if (
        key === "YRO_CARD" ||
        key === "YRO_CARD_LIST" ||
        key === "cardObj" ||
        key === "cardObjList" ||
        key === "_private"
      )
        visit(item, depth + 1);
    }
  };
  visit(args, 0);
  return values;
}

function toCard(value: unknown): YroCardState | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = numberValue(record.id);
  const typeId = numberValue(record.type_arg);
  const name = stringValue(record.name);
  if (id === undefined || typeId === undefined || !name) return undefined;
  const player = numberValue(record.player) ?? numberValue(record.location_arg);
  const position = asRecord(record.position);
  const row = numberValue(position?.row);
  const column = numberValue(position?.col);
  return {
    id,
    typeId,
    name,
    ...optionalNumber(record, "cost"),
    ...optionalNumber(record, "power"),
    ...(player === undefined ? {} : { ownerId: String(player) }),
    ...(stringValue(record.location)
      ? { zone: stringValue(record.location)! }
      : {}),
    ...(row === undefined || column === undefined
      ? {}
      : { position: { row, column } }),
  };
}

function addVisualEvidence(
  card: YroCardState,
  context: GenericGameContext,
): YroCardState {
  const visual = context.visiblePage.visuals?.find((candidate) =>
    visualMatchesCard(candidate, card.id),
  );
  if (!visual) return card;
  const sprite = visual.asset.sprite ?? spriteForType(card.typeId);
  const tableauLocation = visualTableauLocation(visual);
  return {
    ...card,
    ...(tableauLocation
      ? {
          ownerId: tableauLocation.ownerId,
          zone: "playerTableau",
          position: tableauLocation.position,
        }
      : {}),
    visual: {
      assetUrl: visual.asset.url,
      ...(sprite ? { sprite } : {}),
      ...(visual.id ? { elementId: visual.id } : {}),
      ...(visual.containerId ? { containerId: visual.containerId } : {}),
    },
  };
}

function applyVisibleTableauEvidence(
  state: YroState,
  context: GenericGameContext,
): void {
  for (const visual of context.visiblePage.visuals ?? []) {
    const location = visualTableauLocation(visual);
    const id = visualCardId(visual);
    if (!location || id === undefined) continue;

    const existing =
      state.tableau.find((card) => card.id === id) ??
      state.currentPlayerHand.find((card) => card.id === id);
    const definition = definitionForVisual(state, visual);
    if (!existing && !definition) continue;

    const card: YroCardState = existing ?? {
      id,
      typeId: definition!.typeId,
      name: definition!.name,
      ...(definition!.cost === undefined ? {} : { cost: definition!.cost }),
      ...(definition!.power === undefined ? {} : { power: definition!.power }),
    };
    removeCards(state.currentPlayerHand, [id]);
    upsertCard(state.tableau, {
      ...card,
      ownerId: location.ownerId,
      zone: "playerTableau",
      position: location.position,
    });
  }
}

function visualTableauLocation(
  visual: VisibleVisualElement,
): { ownerId: string; position: { row: number; column: number } } | undefined {
  const owner = /^playerTableau_([0-9]+)$/i.exec(visual.containerId ?? "");
  const slot = /^(-?[0-9]+)_(-?[0-9]+)$/.exec(
    visual.data?.slotId?.trim() ?? "",
  );
  if (!owner || !slot) return undefined;
  return {
    ownerId: owner[1]!,
    position: { column: Number(slot[1]), row: Number(slot[2]) },
  };
}

function visualCardId(visual: VisibleVisualElement): number | undefined {
  const match = /\byroCard[-_](\d+)(?:[-_]|$)/i.exec(
    `${visual.id ?? ""} ${visual.key}`,
  );
  return match ? numberValue(match[1]) : undefined;
}

function definitionForVisual(
  state: YroState,
  visual: VisibleVisualElement,
): YroCardDefinition | undefined {
  const sprite = visual.asset.sprite;
  if (!sprite) return undefined;
  return state.cardDefinitions.find(
    (definition) =>
      definition.sprite?.columns === sprite.columns &&
      definition.sprite.rows === sprite.rows &&
      definition.sprite.column === sprite.column &&
      definition.sprite.row === sprite.row,
  );
}

function visualMatchesCard(visual: VisibleVisualElement, id: number): boolean {
  const marker = `${visual.id ?? ""} ${visual.key}`;
  return new RegExp(`(?:^|[-_])${id}(?:-(?:front|face))?(?:$|[-_])`, "i").test(
    marker,
  );
}

function spriteForType(typeId: number): VisibleSpriteCrop | undefined {
  const index = typeId + 1 - 100;
  if (!Number.isInteger(index) || index < 0 || index >= 60) return undefined;
  return {
    columns: 10,
    rows: 6,
    column: index % 10,
    row: Math.floor(index / 10),
  };
}

function isCurrentPlayerCard(
  card: YroCardState,
  state: YroState,
  context: GenericGameContext,
): boolean {
  const currentPlayerId = context.identity.playerId ?? state.currentPlayerId;
  return Boolean(currentPlayerId && card.ownerId === currentPlayerId);
}

function notificationCardDetailsVisible(
  notification: YroNotification,
  playerId: string | undefined,
  currentPlayerId: string | undefined,
): boolean {
  const { type } = notification;
  if (
    type === "recruitCards" ||
    type === "allRecruitCards" ||
    type === "placeRecruitedCard" ||
    type === "stepBack_placeAdventurer"
  )
    return true;
  if (type !== "drawCards" && type !== "discardCards") return false;
  const channelPlayerId = privateChannelPlayerId(notification.channel);
  if (!currentPlayerId) return false;
  if (type === "drawCards")
    return (
      channelPlayerId === currentPlayerId &&
      (!playerId || playerId === currentPlayerId)
    );
  return (
    playerId === currentPlayerId &&
    (!channelPlayerId || channelPlayerId === currentPlayerId)
  );
}

function privateChannelPlayerId(channel?: string): string | undefined {
  return /^\/player\/p?([^/]+)$/i.exec(channel ?? "")?.[1];
}

function updateCurrentPlayerId(
  state: YroState,
  context: GenericGameContext,
  notifications: YroNotification[],
): void {
  if (context.identity.playerId) {
    state.currentPlayerId = context.identity.playerId;
    return;
  }
  const privatePlayerIds = [
    ...new Set(
      notifications
        .map((notification) => privateChannelPlayerId(notification.channel))
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (
    privatePlayerIds.length === 1 &&
    (!state.currentPlayerId || state.currentPlayerId === privatePlayerIds[0])
  )
    state.currentPlayerId = privatePlayerIds[0];
}

function upsertPlayer(state: YroState, player: YroPlayerState): void {
  const index = state.players.findIndex(
    (candidate) => candidate.id === player.id,
  );
  if (index < 0) state.players.push(player);
  else state.players[index] = { ...state.players[index], ...player };
  state.players.sort((left, right) => left.id.localeCompare(right.id));
}

function updatePlayerCounter(
  state: YroState,
  playerId: string,
  name: string,
  value: number,
): void {
  const allowed = new Set([
    "score",
    "money",
    "power",
    "magic",
    "magicLevel",
    "technology",
    "technologyLevel",
  ]);
  if (!allowed.has(name)) return;
  const player = state.players.find(
    (candidate) => candidate.id === playerId,
  ) ?? {
    id: playerId,
  };
  upsertPlayer(state, { ...player, [name]: value });
}

function upsertCard(cards: YroCardState[], card: YroCardState): void {
  const index = cards.findIndex((candidate) => candidate.id === card.id);
  if (index < 0) cards.push(card);
  else cards[index] = { ...cards[index], ...card };
  cards.sort((left, right) => left.id - right.id);
}

function removeCards(cards: YroCardState[], ids: number[]): void {
  const removed = new Set(ids);
  for (let index = cards.length - 1; index >= 0; index -= 1) {
    if (removed.has(cards[index]!.id)) cards.splice(index, 1);
  }
}

function upsertDefinition(
  state: YroState,
  definition: YroCardDefinition,
): void {
  const index = state.cardDefinitions.findIndex(
    (candidate) => candidate.typeId === definition.typeId,
  );
  if (index < 0) state.cardDefinitions.push(definition);
  else
    state.cardDefinitions[index] = {
      ...state.cardDefinitions[index],
      ...definition,
    };
  state.cardDefinitions.sort((left, right) => left.typeId - right.typeId);
}

function extractNotifications(raw: unknown): YroNotification[] {
  const notifications: YroNotification[] = [];
  const seen = new WeakSet<object>();
  let visited = 0;
  const visit = (
    value: unknown,
    path: string,
    depth: number,
    channel?: string,
  ): void => {
    if (
      depth > 12 ||
      visited >= 20_000 ||
      value === null ||
      typeof value !== "object"
    )
      return;
    if (seen.has(value)) return;
    seen.add(value);
    visited += 1;
    if (Array.isArray(value)) {
      value
        .slice(0, 5_000)
        .forEach((item, index) =>
          visit(item, `${path}[${index}]`, depth + 1, channel),
        );
      return;
    }
    const record = value as JsonRecord;
    const currentChannel = stringValue(record.channel) ?? channel;
    const type = stringValue(record.type);
    const args = asRecord(record.args);
    const log = stringValue(record.log);
    if (type && (args || log)) {
      const uid = stringValue(record.uid);
      notifications.push({
        key: uid ?? `${path}:${type}:${stableNotificationSuffix(args)}`,
        ...(uid ? { uid } : {}),
        ...(currentChannel ? { channel: currentChannel } : {}),
        type,
        ...(log ? { log } : {}),
        args: args ?? {},
      });
      return;
    }
    for (const [key, item] of Object.entries(record))
      visit(item, `${path}.${key}`, depth + 1, currentChannel);
  };
  visit(parseJsonValue(raw), "$", 0);
  return notifications;
}

function stableNotificationSuffix(args: JsonRecord | undefined): string {
  if (!args) return "none";
  return [
    playerIdFrom(args) ?? "-",
    stringValue(args.cardName) ?? "-",
    numberValue(args.qty) ?? numberValue(args.nb) ?? "-",
  ].join(":");
}

function summarizeParsedEvent(
  summaries: string[],
  observation?: ObservedEventEnvelope,
): string[] {
  if (!summaries.length) return [];
  if (summaries.length <= 6) return summaries;
  const source = observation?.endpoint
    ? new URL(observation.endpoint).pathname
    : (observation?.source ?? "observation");
  return [
    `Parsed ${summaries.length} verified YRO operations from ${source}.`,
    ...summaries.slice(-5),
  ];
}

function findGameData(raw: unknown): JsonRecord | undefined {
  const record = asRecord(parseJsonValue(raw));
  if (!record) return undefined;
  const nested = asRecord(record.g_gamedatas);
  if (nested) return nested;
  if (record.players && (record._cardCollection || record._playersUIData))
    return record;
  return undefined;
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 500)
    : undefined;
}

function numberValue(value: unknown): number | undefined {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(number) ? number : undefined;
}

function optionalNumber(
  record: JsonRecord,
  key: string,
): Record<string, number> {
  const value = numberValue(record[key]);
  return value === undefined ? {} : { [key]: value };
}

function numberFields(
  record: JsonRecord,
  keys: string[],
): Record<string, number> {
  return Object.assign({}, ...keys.map((key) => optionalNumber(record, key)));
}

function stringField(record: JsonRecord, key: string): Record<string, string> {
  const value = stringValue(record[key]);
  return value ? { [key]: value } : {};
}

function cardEffects(value: unknown): { effects?: YroCardEffect[] } {
  if (!Array.isArray(value)) return {};
  const effects = value.flatMap((item) => {
    const record = asRecord(item);
    const phase = numberValue(record?.phase);
    const text = stringValue(record?.text);
    return phase === undefined || !text ? [] : [{ phase, text }];
  });
  return effects.length ? { effects: effects.slice(0, 20) } : {};
}

function playerIdFrom(args: JsonRecord): string | undefined {
  const value =
    numberValue(args.player_id) ??
    numberValue(args.playerId) ??
    stringValue(args.player_id) ??
    stringValue(args.playerId);
  return value === undefined ? undefined : String(value);
}

function resourceName(log?: string): string {
  if (!log) return "resource";
  if (/\bVP\b|victory point/i.test(log)) return "VP";
  if (log.includes("${magic}")) return "Magic";
  if (log.includes("${technology}")) return "Technology";
  if (log.includes("${money}")) return "Money";
  return "resource";
}

function nameList(names: string[]): string {
  return names.length ? `: ${[...new Set(names)].join(", ")}` : "";
}

function cleanLog(value?: string): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/\$\{[^}]+\}/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, 500) : undefined;
}

export default yroMod;
