import { randomBytes } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  readdir,
  rename,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";

import { diffVisibleFields } from "@bga-ai-coach/core";
import type {
  CapturedEvent,
  GameIdentity,
  GenericGameContext,
  ObservedEventEnvelope,
} from "@bga-ai-coach/protocol";

export interface CaptureManifest {
  schemaVersion: 1;
  sessionId: string;
  identity: GameIdentity;
  startedAt: number;
  stoppedAt?: number;
  status: "active" | "complete";
  eventCount: number;
  rawCapture: true;
  notice: string;
}

export interface CaptureStatus {
  active: boolean;
  sessionId?: string;
  gameSlug?: string;
  directory?: string;
  eventCount: number;
  startedAt?: number;
}

interface ActiveCapture {
  manifest: CaptureManifest;
  directory: string;
  initialized: boolean;
  queue: Promise<void>;
}

export class CaptureService {
  readonly #sessionsDirectory: string;
  #active?: ActiveCapture;
  #lastCompleted?: CaptureStatus;

  constructor(sessionsDirectory: string) {
    this.#sessionsDirectory = sessionsDirectory;
  }

  status(): CaptureStatus {
    if (!this.#active)
      return this.#lastCompleted ?? { active: false, eventCount: 0 };
    const { manifest, directory } = this.#active;
    return {
      active: true,
      sessionId: manifest.sessionId,
      gameSlug: manifest.identity.gameSlug,
      directory,
      eventCount: manifest.eventCount,
      startedAt: manifest.startedAt,
    };
  }

  async start(identity: GameIdentity): Promise<CaptureStatus> {
    if (this.#active) throw new Error("A Developer Capture is already active.");
    const startedAt = Date.now();
    const sessionId = createSessionId(startedAt);
    const directory = join(
      this.#sessionsDirectory,
      safeSegment(identity.gameSlug),
      sessionId,
    );
    await Promise.all([
      mkdir(join(directory, "initial"), { recursive: true }),
      mkdir(join(directory, "events"), { recursive: true }),
      mkdir(join(directory, "snapshots"), { recursive: true }),
    ]);
    const manifest: CaptureManifest = {
      schemaVersion: 1,
      sessionId,
      identity,
      startedAt,
      status: "active",
      eventCount: 0,
      rawCapture: true,
      notice:
        "Opt-in developer capture. Review and redact personal or table data before sharing.",
    };
    await writeJsonAtomic(join(directory, "manifest.json"), manifest);
    this.#active = {
      manifest,
      directory,
      initialized: false,
      queue: Promise.resolve(),
    };
    this.#lastCompleted = undefined;
    return this.status();
  }

  async record(
    envelope: ObservedEventEnvelope,
    safe: GenericGameContext,
    modState?: unknown,
  ): Promise<void> {
    const active = this.#active;
    if (!active || !sameTable(active.manifest.identity, envelope.identity))
      return;
    active.queue = active.queue.then(() =>
      this.#recordNow(active, envelope, safe, modState),
    );
    await active.queue;
  }

  async stop(): Promise<CaptureStatus> {
    const active = this.#active;
    if (!active) throw new Error("No Developer Capture is active.");
    await active.queue;
    active.manifest.status = "complete";
    active.manifest.stoppedAt = Date.now();
    await writeJsonAtomic(
      join(active.directory, "manifest.json"),
      active.manifest,
    );
    const status: CaptureStatus = {
      active: false,
      sessionId: active.manifest.sessionId,
      gameSlug: active.manifest.identity.gameSlug,
      directory: active.directory,
      eventCount: active.manifest.eventCount,
      startedAt: active.manifest.startedAt,
    };
    this.#lastCompleted = status;
    this.#active = undefined;
    return status;
  }

  async listSessions(): Promise<CaptureManifest[]> {
    const manifests: CaptureManifest[] = [];
    let games: string[] = [];
    try {
      games = await readdir(this.#sessionsDirectory);
    } catch {
      return [];
    }
    for (const gameSlug of games) {
      const gameDirectory = join(this.#sessionsDirectory, gameSlug);
      let sessions: string[] = [];
      try {
        sessions = await readdir(gameDirectory);
      } catch {
        continue;
      }
      for (const sessionId of sessions) {
        try {
          const value = JSON.parse(
            await readFile(
              join(gameDirectory, sessionId, "manifest.json"),
              "utf8",
            ),
          ) as CaptureManifest;
          if (
            value.schemaVersion === 1 &&
            value.sessionId === basename(sessionId)
          )
            manifests.push(value);
        } catch {
          // Ignore incomplete or non-session directories.
        }
      }
    }
    return manifests.sort((a, b) => b.startedAt - a.startedAt);
  }

  async #recordNow(
    active: ActiveCapture,
    envelope: ObservedEventEnvelope,
    safe: GenericGameContext,
    modState?: unknown,
  ): Promise<void> {
    if (!active.initialized) {
      await Promise.all([
        writeJsonAtomic(
          join(active.directory, "initial", "raw.json"),
          envelope.raw ?? null,
        ),
        writeJsonAtomic(join(active.directory, "initial", "safe.json"), safe),
      ]);
      active.initialized = true;
    }

    active.manifest.eventCount += 1;
    const sequence = active.manifest.eventCount.toString().padStart(6, "0");
    const changedVisibleFields = diffVisibleFields(
      envelope.visibleBefore,
      envelope.visibleAfter,
    );
    const captured: CapturedEvent = {
      ...envelope,
      id: envelope.id ?? `${active.manifest.sessionId}:${sequence}`,
      safe,
      ...(changedVisibleFields.length ? { changedVisibleFields } : {}),
    };
    await Promise.all([
      writeJsonAtomic(
        join(active.directory, "events", `${sequence}.json`),
        captured,
      ),
      writeJsonAtomic(join(active.directory, "snapshots", `${sequence}.json`), {
        timestamp: envelope.timestamp,
        safe,
        ...(modState !== undefined ? { modState } : {}),
      }),
      appendFile(
        join(active.directory, "timeline.jsonl"),
        `${jsonStringify({
          sequence: active.manifest.eventCount,
          timestamp: envelope.timestamp,
          source: envelope.source,
          eventName: envelope.eventName,
          endpoint: envelope.endpoint,
          changedVisibleFields,
        })}\n`,
        "utf8",
      ),
    ]);
    await writeJsonAtomic(
      join(active.directory, "manifest.json"),
      active.manifest,
    );
  }
}

function createSessionId(timestamp: number): string {
  return `${new Date(timestamp).toISOString().replace(/[-:.]/g, "")}-${randomBytes(3).toString("hex")}`;
}

function safeSegment(value: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(value))
    throw new Error(`Unsafe path segment: ${value}`);
  return value;
}

function sameTable(a: GameIdentity, b: GameIdentity): boolean {
  return a.gameSlug === b.gameSlug && (a.tableId ?? "-") === (b.tableId ?? "-");
}

async function writeJsonAtomic(
  filename: string,
  value: unknown,
): Promise<void> {
  const temporary = `${filename}.tmp`;
  await writeFile(temporary, `${jsonStringify(value, 2)}\n`, "utf8");
  await rename(temporary, filename);
}

function jsonStringify(value: unknown, space?: number): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(
    value,
    (_key, item: unknown) => {
      if (typeof item === "bigint") return item.toString();
      if (typeof item === "object" && item !== null) {
        if (seen.has(item)) return "[Circular]";
        seen.add(item);
      }
      return item;
    },
    space,
  );
}
