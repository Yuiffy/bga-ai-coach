import type { GameMod, ParserResult } from "@bga-ai-coach/mod-sdk";
import type {
  GenericEvent,
  GenericGameContext,
  ObservedEventEnvelope,
  VisibilityClaim,
} from "@bga-ai-coach/protocol";

export interface ActiveModState {
  mod: GameMod<unknown>;
  state: unknown;
  unknownFields: string[];
  visibilityClaims: VisibilityClaim[];
  eventSummaries: string[];
}

export class ModRegistry {
  readonly #mods = new Map<string, GameMod<unknown>>();
  readonly #states = new Map<string, ActiveModState>();

  register<TState>(mod: GameMod<TState>): void {
    if (this.#mods.has(mod.manifest.gameSlug)) {
      throw new Error(
        `A Mod is already registered for ${mod.manifest.gameSlug}.`,
      );
    }
    this.#mods.set(mod.manifest.gameSlug, mod as GameMod<unknown>);
  }

  find(gameSlug: string): GameMod<unknown> | undefined {
    return this.#mods.get(gameSlug);
  }

  list(): GameMod<unknown>[] {
    return [...this.#mods.values()].sort((a, b) =>
      a.manifest.displayName.localeCompare(b.manifest.displayName),
    );
  }

  apply(
    context: GenericGameContext,
    event: GenericEvent,
    observation?: ObservedEventEnvelope,
  ): ActiveModState | undefined {
    const mod = this.find(context.identity.gameSlug);
    if (!mod?.parser) return undefined;
    const stateKey = [
      context.identity.gameSlug,
      context.identity.tableId ?? "-",
    ].join(":");
    const active = this.#states.get(stateKey);
    const parserObservation = mod.parser.requiresRawObservation
      ? observation
      : undefined;
    const result: ParserResult<unknown> = active
      ? mod.parser.applyEvent(active.state, event, context, parserObservation)
      : mod.parser.createInitialState(context, parserObservation);
    const next = {
      mod,
      state: result.state,
      unknownFields: result.unknownFields ?? [],
      visibilityClaims: result.visibilityClaims ?? [],
      eventSummaries: result.eventSummaries ?? [],
    };
    this.#states.set(stateKey, next);
    return next;
  }

  getState(gameSlug: string, tableId?: string): ActiveModState | undefined {
    return this.#states.get([gameSlug, tableId ?? "-"].join(":"));
  }
}
