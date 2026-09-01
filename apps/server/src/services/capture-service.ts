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

import { ModLearningJournal } from "./mod-learning-journal.js";

export interface CaptureManifest {
  schemaVersion: 1;
  sessionId: string;
  identity: GameIdentity;
  startedAt: number;
  stoppedAt?: number;
  status: "active" | "complete";
  eventCount: number;
  learningEvidenceCount?: number;
  learningJournal?: "learning/evidence.jsonl";
  rawCapture: true;
  notice: string;
}

export interface CaptureStatus {
  active: boolean;
  eventCount: number;
  sessionCount: number;
  sessions: CaptureSessionStatus[];
  startedAt?: number;
  stoppedAt?: number;
}

export interface CaptureSessionStatus {
  sessionId: string;
  identity: GameIdentity;
  directory: string;
  eventCount: number;
  startedAt: number;
}

interface ActiveCapture {
  manifest: CaptureManifest;
  directory: string;
  initialized: boolean;
  learning: ModLearningJournal;
  queue: Promise<void>;
}

interface ActiveCaptureSet {
  startedAt: number;
  captures: Map<string, ActiveCapture>;
}

export class CaptureService {
  readonly #sessionsDirectory: string;
  #active?: ActiveCaptureSet;
  #lastCompleted?: CaptureStatus;

  constructor(sessionsDirectory: string) {
    this.#sessionsDirectory = sessionsDirectory;
  }

  status(): CaptureStatus {
    if (!this.#active)
      return (
        this.#lastCompleted ?? {
          active: false,
          eventCount: 0,
          sessionCount: 0,
          sessions: [],
        }
      );
    return captureSetStatus(this.#active, true);
  }

  async start(): Promise<CaptureStatus> {
    if (this.#active) throw new Error("A Developer Capture is already active.");
    this.#active = {
      startedAt: Date.now(),
      captures: new Map(),
    };
    this.#lastCompleted = undefined;
    return this.status();
  }

  async record(
    envelope: ObservedEventEnvelope,
    safe: GenericGameContext,
    modState?: unknown,
  ): Promise<void> {
    const activeSet = this.#active;
    if (!activeSet || !envelope.identity.tableId) return;
    const active = this.#ensureCapture(activeSet, envelope.identity);
    active.queue = active.queue.then(() =>
      this.#recordNow(active, envelope, safe, modState),
    );
    await active.queue;
  }

  async stop(): Promise<CaptureStatus> {
    const activeSet = this.#active;
    if (!activeSet) throw new Error("No Developer Capture is active.");
    this.#active = undefined;
    const captures = [...activeSet.captures.values()];
    await Promise.all(captures.map((active) => active.queue));
    const stoppedAt = Date.now();
    await Promise.all(
      captures.map(async (active) => {
        active.manifest.status = "complete";
        active.manifest.stoppedAt = stoppedAt;
        await writeJsonAtomic(
          join(active.directory, "manifest.json"),
          active.manifest,
        );
      }),
    );
    const status = captureSetStatus(activeSet, false, stoppedAt);
    this.#lastCompleted = status;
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

  #ensureCapture(
    activeSet: ActiveCaptureSet,
    identity: GameIdentity,
  ): ActiveCapture {
    const key = tableCaptureKey(identity);
    const existing = activeSet.captures.get(key);
    if (existing) return existing;

    const startedAt = Date.now();
    const sessionId = createSessionId(startedAt);
    const directory = join(
      this.#sessionsDirectory,
      safeSegment(identity.gameSlug),
      sessionId,
    );
    const manifest: CaptureManifest = {
      schemaVersion: 1,
      sessionId,
      identity,
      startedAt,
      status: "active",
      eventCount: 0,
      learningEvidenceCount: 0,
      learningJournal: "learning/evidence.jsonl",
      rawCapture: true,
      notice:
        "Opt-in developer capture. Review and redact personal or table data before sharing.",
    };
    const queue = Promise.all([
      mkdir(join(directory, "initial"), { recursive: true }),
      mkdir(join(directory, "events"), { recursive: true }),
      mkdir(join(directory, "snapshots"), { recursive: true }),
      mkdir(join(directory, "learning"), { recursive: true }),
    ])
      .then(() =>
        Promise.all([
          writeJsonAtomic(join(directory, "manifest.json"), manifest),
          writeFile(join(directory, "learning", "evidence.jsonl"), "", "utf8"),
        ]),
      )
      .then(() => undefined);
    const active: ActiveCapture = {
      manifest,
      directory,
      initialized: false,
      learning: new ModLearningJournal(),
      queue,
    };
    activeSet.captures.set(key, active);
    return active;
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
    const learningEvidence = active.learning.observe(
      envelope,
      safe,
      active.manifest.eventCount,
      captured.id,
    );
    active.manifest.learningEvidenceCount =
      (active.manifest.learningEvidenceCount ?? 0) + learningEvidence.length;
    const writes: Promise<void>[] = [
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
    ];
    if (learningEvidence.length)
      writes.push(
        appendFile(
          join(active.directory, "learning", "evidence.jsonl"),
          `${learningEvidence.map((item) => jsonStringify(item)).join("\n")}\n`,
          "utf8",
        ),
      );
    await Promise.all(writes);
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

function tableCaptureKey(identity: GameIdentity): string {
  return `${identity.gameSlug}:${identity.tableId}`;
}

function captureSetStatus(
  activeSet: ActiveCaptureSet,
  active: boolean,
  stoppedAt?: number,
): CaptureStatus {
  const sessions = [...activeSet.captures.values()]
    .map(({ manifest, directory }) => ({
      sessionId: manifest.sessionId,
      identity: manifest.identity,
      directory,
      eventCount: manifest.eventCount,
      startedAt: manifest.startedAt,
    }))
    .sort((a, b) => a.startedAt - b.startedAt);
  return {
    active,
    eventCount: sessions.reduce(
      (total, session) => total + session.eventCount,
      0,
    ),
    sessionCount: sessions.length,
    sessions,
    startedAt: activeSet.startedAt,
    ...(stoppedAt === undefined ? {} : { stoppedAt }),
  };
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
