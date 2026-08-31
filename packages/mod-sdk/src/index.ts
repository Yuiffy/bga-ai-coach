import type {
  GenericEvent,
  GenericGameContext,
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
}

export interface ParserMod<TState> {
  createInitialState(context: GenericGameContext): ParserResult<TState>;
  applyEvent(
    state: TState,
    event: GenericEvent,
    context: GenericGameContext,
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
