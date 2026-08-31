import type { CapturedEvent, GenericGameContext } from "@bga-ai-coach/protocol";

export interface ReplayFrame<TModState = unknown> {
  index: number;
  total: number;
  event?: CapturedEvent;
  safeState?: GenericGameContext;
  modState?: TModState;
}

export type ReplayReducer<TModState> = (
  previous: TModState | undefined,
  event: CapturedEvent,
  safeState: GenericGameContext | undefined,
) => TModState | undefined;

export class ReplayEngine<TModState = unknown> {
  readonly #initialSafe?: GenericGameContext;
  readonly #events: CapturedEvent[];
  readonly #reduceMod?: ReplayReducer<TModState>;
  #index = 0;
  #modState?: TModState;

  constructor(options: {
    initialSafe?: GenericGameContext;
    events: CapturedEvent[];
    reduceMod?: ReplayReducer<TModState>;
  }) {
    this.#initialSafe = options.initialSafe;
    this.#events = options.events;
    this.#reduceMod = options.reduceMod;
  }

  reset(): ReplayFrame<TModState> {
    this.#index = 0;
    this.#modState = undefined;
    return this.current();
  }

  current(): ReplayFrame<TModState> {
    if (this.#index === 0) {
      return {
        index: 0,
        total: this.#events.length,
        ...(this.#initialSafe ? { safeState: this.#initialSafe } : {}),
      };
    }
    const event = this.#events[this.#index - 1];
    return {
      index: this.#index,
      total: this.#events.length,
      ...(event ? { event } : {}),
      ...(event?.safe ? { safeState: event.safe } : {}),
      ...(this.#modState !== undefined ? { modState: this.#modState } : {}),
    };
  }

  step(): ReplayFrame<TModState> {
    if (this.#index >= this.#events.length) return this.current();
    const event = this.#events[this.#index];
    if (!event) return this.current();
    if (this.#reduceMod)
      this.#modState = this.#reduceMod(this.#modState, event, event.safe);
    this.#index += 1;
    return this.current();
  }
}
