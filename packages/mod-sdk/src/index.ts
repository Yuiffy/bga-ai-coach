import type {
  GenericEvent,
  GenericGameContext,
  ObservedEventEnvelope,
  RulesSource,
  VisibilityClaim,
} from "@bga-ai-coach/protocol";

export interface GameModManifest {
  id: string;
  gameSlug: string;
  displayName: string;
  version: string;
  description: string;
  evidenceStatus: "rules-only" | "synthetic-fixtures" | "capture-verified";
}

export interface RulesMod {
  sources?: RulesSource[];
  terminology?: Record<string, string[]>;
}

export interface ParserResult<TState> {
  state: TState;
  visibilityClaims?: VisibilityClaim[];
  unknownFields?: string[];
  eventSummaries?: string[];
}

export interface ParserMod<TState> {
  requiresRawObservation?: boolean;
  createInitialState(
    context: GenericGameContext,
    observation?: ObservedEventEnvelope,
  ): ParserResult<TState>;
  applyEvent(
    state: TState,
    event: GenericEvent,
    context: GenericGameContext,
    observation?: ObservedEventEnvelope,
  ): ParserResult<TState>;
}

export interface DerivedFact {
  id: string;
  label: string;
  value: string;
  ruleChunkIds?: string[];
}

export interface DerivedFactsMod<TState> {
  derive(state: TState, context: GenericGameContext): DerivedFact[];
}

export interface TeachingNote {
  id: string;
  text: string;
  kind: "timing" | "requirement" | "reminder";
}

export interface StrategyMod<TState> {
  teachingNotes(state: TState, context: GenericGameContext): TeachingNote[];
}

export interface GameMod<TState = unknown> {
  manifest: GameModManifest;
  rules?: RulesMod;
  parser?: ParserMod<TState>;
  derived?: DerivedFactsMod<TState>;
  strategy?: StrategyMod<TState>;
}

export function defineGameMod<TState>(mod: GameMod<TState>): GameMod<TState> {
  return mod;
}
