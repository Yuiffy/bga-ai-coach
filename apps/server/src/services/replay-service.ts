import { readFile, readdir } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

import {
  ReplayEngine,
  type ModRegistry,
  type ReplayFrame,
} from "@bga-ai-coach/core";
import type { ParserMod } from "@bga-ai-coach/mod-sdk";
import type {
  CapturedEvent,
  GenericEvent,
  GenericGameContext,
} from "@bga-ai-coach/protocol";

import type { CaptureManifest } from "./capture-service.js";

export interface ReplayBundle {
  directory: string;
  manifest: CaptureManifest;
  initialSafe?: GenericGameContext;
  events: CapturedEvent[];
}

export class ReplayService {
  readonly #sessionsDirectory: string;
  readonly #mods: ModRegistry;
  #bundle?: ReplayBundle;
  #engine?: ReplayEngine<unknown>;

  constructor(sessionsDirectory: string, mods: ModRegistry) {
    this.#sessionsDirectory = resolve(sessionsDirectory);
    this.#mods = mods;
  }

  async load(gameSlug: string, sessionId: string): Promise<ReplayFrame> {
    assertSegment(gameSlug);
    assertSegment(sessionId);
    const directory = resolve(this.#sessionsDirectory, gameSlug, sessionId);
    assertInside(this.#sessionsDirectory, directory);
    this.#bundle = await loadReplayBundle(directory);
    const parser = this.#mods.find(gameSlug)?.parser as
      ParserMod<unknown> | undefined;
    this.#engine = new ReplayEngine({
      initialSafe: this.#bundle.initialSafe,
      events: this.#bundle.events,
      ...(parser ? { reduceMod: makeModReducer(parser) } : {}),
    });
    return this.#engine.current();
  }

  step(): ReplayFrame {
    if (!this.#engine)
      throw new Error("Load a session before stepping Replay.");
    return this.#engine.step();
  }

  reset(): ReplayFrame {
    if (!this.#engine)
      throw new Error("Load a session before resetting Replay.");
    return this.#engine.reset();
  }

  info(): { manifest?: CaptureManifest; frame?: ReplayFrame } {
    return {
      ...(this.#bundle ? { manifest: this.#bundle.manifest } : {}),
      ...(this.#engine ? { frame: this.#engine.current() } : {}),
    };
  }
}

export async function loadReplayBundle(
  directory: string,
): Promise<ReplayBundle> {
  const resolved = resolve(directory);
  const manifest = JSON.parse(
    await readFile(join(resolved, "manifest.json"), "utf8"),
  ) as CaptureManifest;
  if (manifest.schemaVersion !== 1)
    throw new Error("Unsupported capture schema version.");

  let initialSafe: GenericGameContext | undefined;
  try {
    initialSafe = JSON.parse(
      await readFile(join(resolved, "initial", "safe.json"), "utf8"),
    ) as GenericGameContext;
  } catch {
    initialSafe = undefined;
  }

  const eventDirectory = join(resolved, "events");
  const filenames = (await readdir(eventDirectory))
    .filter((name) => /^\d{6}\.json$/.test(name))
    .sort();
  const events: CapturedEvent[] = [];
  for (const filename of filenames) {
    events.push(
      JSON.parse(
        await readFile(join(eventDirectory, filename), "utf8"),
      ) as CapturedEvent,
    );
  }

  return {
    directory: resolved,
    manifest,
    ...(initialSafe ? { initialSafe } : {}),
    events,
  };
}

function makeModReducer(parser: ParserMod<unknown>) {
  return (
    previous: unknown,
    event: CapturedEvent,
    safeState: GenericGameContext | undefined,
  ): unknown => {
    if (!safeState) return previous;
    const observation = parser.requiresRawObservation ? event : undefined;
    if (previous === undefined)
      return parser.createInitialState(safeState, observation).state;
    const genericEvent: GenericEvent = {
      id: event.id,
      timestamp: event.timestamp,
      source: event.source,
      ...(event.eventName ? { eventName: event.eventName } : {}),
      ...(event.endpoint ? { endpoint: event.endpoint } : {}),
    };
    return parser.applyEvent(previous, genericEvent, safeState, observation)
      .state;
  };
}

function assertSegment(value: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value))
    throw new Error("Invalid session path segment.");
}

function assertInside(root: string, target: string): void {
  const path = relative(root, target);
  if (path.startsWith("..") || isAbsolute(path))
    throw new Error("Session path escapes the sessions directory.");
}
