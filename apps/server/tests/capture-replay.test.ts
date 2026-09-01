import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { afterEach, describe, expect, it } from "vitest";

import { ModRegistry } from "@bga-ai-coach/core";
import arnakMod from "@bga-ai-coach/mod-arnak";
import type { GameIdentity, GenericGameContext } from "@bga-ai-coach/protocol";

import { CaptureService } from "../src/services/capture-service.js";
import { ReplayService } from "../src/services/replay-service.js";

let directory: string | undefined;

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe("Capture and Replay", () => {
  it("writes the documented session layout and replays visible changes", async () => {
    directory = await mkdtemp(join(tmpdir(), "bga-coach-test-"));
    const capture = new CaptureService(directory);
    const identity: GameIdentity = {
      platform: "bga",
      gameSlug: "arnak",
      tableId: "42",
      playerId: "7",
    };
    const safe: GenericGameContext = {
      identity,
      visiblePage: { text: "Round 2", fields: { round: 2 } },
      recentEvents: [],
    };
    const started = await capture.start();
    expect(started).toMatchObject({
      active: true,
      eventCount: 0,
      sessionCount: 0,
      sessions: [],
    });
    await capture.record(
      {
        identity,
        timestamp: 1,
        source: "dom",
        eventName: "visible-change",
        raw: { fixture: true },
        visibleBefore: { fields: { round: 1 } },
        visibleAfter: { fields: { round: 2 } },
      },
      safe,
      { round: 2 },
    );
    const stopped = await capture.stop();

    expect(stopped.eventCount).toBe(1);
    expect(stopped.sessionCount).toBe(1);
    const [session] = stopped.sessions;
    expect(session).toBeDefined();
    const manifestPath = join(session!.directory, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      status: string;
    };
    expect(manifest.status).toBe("complete");
    const event = JSON.parse(
      await readFile(join(session!.directory, "events", "000001.json"), "utf8"),
    ) as { changedVisibleFields: unknown[] };
    expect(event.changedVisibleFields).toEqual([
      { key: "round", before: 1, after: 2 },
    ]);

    const mods = new ModRegistry();
    mods.register(arnakMod);
    const replay = new ReplayService(directory, mods);
    const initial = await replay.load("arnak", session!.sessionId);
    expect(initial).toMatchObject({ index: 0, total: 1 });
    expect(replay.step()).toMatchObject({ index: 1, modState: { round: 2 } });
  });

  it("records every table into its own session and ignores non-table pages", async () => {
    directory = await mkdtemp(join(tmpdir(), "bga-coach-test-"));
    const capture = new CaptureService(directory);
    const arnak: GameIdentity = {
      platform: "bga",
      gameSlug: "arnak",
      tableId: "42",
      playerId: "7",
    };
    const yro: GameIdentity = {
      platform: "bga",
      gameSlug: "yro",
      tableId: "99",
      playerId: "7",
    };
    const gamePanel: GameIdentity = {
      platform: "bga",
      gameSlug: "arnak",
      playerId: "7",
    };
    const safe = (identity: GameIdentity): GenericGameContext => ({
      identity,
      visiblePage: { text: `${identity.gameSlug} visible state` },
      recentEvents: [],
    });
    const event = (identity: GameIdentity, timestamp: number) => ({
      identity,
      timestamp,
      source: "dom" as const,
      eventName: "visible-change",
      visibleAfter: { text: `${identity.gameSlug}:${timestamp}` },
    });

    await capture.start();
    await Promise.all([
      capture.record(event(arnak, 1), safe(arnak)),
      capture.record(event(yro, 2), safe(yro)),
      capture.record(event(arnak, 3), safe(arnak)),
      capture.record(event(gamePanel, 4), safe(gamePanel)),
    ]);

    expect(capture.status()).toMatchObject({
      active: true,
      eventCount: 3,
      sessionCount: 2,
    });
    expect(
      capture
        .status()
        .sessions.map(
          (session) =>
            `${session.identity.gameSlug}:${session.identity.tableId}:${session.eventCount}`,
        )
        .sort(),
    ).toEqual(["arnak:42:2", "yro:99:1"]);

    const stopped = await capture.stop();
    expect(stopped).toMatchObject({
      active: false,
      eventCount: 3,
      sessionCount: 2,
    });
    const manifests = await capture.listSessions();
    expect(manifests).toHaveLength(2);
    expect(manifests.every((manifest) => manifest.status === "complete")).toBe(
      true,
    );
  });

  it("builds a cross-event raw-to-visual learning journal only during Developer Capture", async () => {
    directory = await mkdtemp(join(tmpdir(), "bga-coach-learning-"));
    const capture = new CaptureService(directory);
    const identity: GameIdentity = {
      platform: "bga",
      gameSlug: "yro",
      tableId: "42",
      playerId: "7",
    };
    const emptySafe: GenericGameContext = {
      identity,
      visiblePage: {},
      recentEvents: [],
    };

    await capture.record(
      {
        identity,
        timestamp: 1,
        source: "initial",
        raw: { card: { id: 53, type_arg: 104, name: "Moon Priestess" } },
      },
      emptySafe,
    );
    expect(await capture.listSessions()).toEqual([]);

    await capture.start();
    await capture.record(
      {
        identity,
        timestamp: 2,
        source: "initial",
        raw: { card: { id: 53, type_arg: 104, name: "Moon Priestess" } },
      },
      emptySafe,
    );
    const visualSafe: GenericGameContext = {
      identity,
      visiblePage: {
        visuals: [
          {
            key: "yroCard-53-front",
            id: "yroCard-53-front",
            asset: {
              kind: "background",
              url: "https://x.boardgamearena.net/data/yro/Cards.jpg",
              sprite: { columns: 10, rows: 6, column: 5, row: 0 },
            },
          },
        ],
      },
      recentEvents: [],
    };
    await capture.record(
      {
        identity,
        timestamp: 3,
        source: "dom",
        visibleAfter: visualSafe.visiblePage,
      },
      visualSafe,
    );
    const stopped = await capture.stop();
    const [session] = stopped.sessions;
    const lines = (
      await readFile(
        join(session!.directory, "learning", "evidence.jsonl"),
        "utf8",
      )
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "raw-entity",
          entity: expect.objectContaining({
            instanceId: 53,
            typeArg: 104,
            name: "Moon Priestess",
            rawPaths: ["$.card"],
          }),
        }),
        expect.objectContaining({
          kind: "visual-correlation",
          sequence: 2,
          matchedBy: expect.arrayContaining(["instance-id"]),
          visual: expect.objectContaining({
            key: "yroCard-53-front",
            asset: expect.objectContaining({
              sprite: { columns: 10, rows: 6, column: 5, row: 0 },
            }),
          }),
        }),
      ]),
    );
    const manifest = JSON.parse(
      await readFile(join(session!.directory, "manifest.json"), "utf8"),
    ) as { learningEvidenceCount: number; learningJournal: string };
    expect(manifest.learningEvidenceCount).toBe(lines.length);
    expect(manifest.learningJournal).toBe("learning/evidence.jsonl");
  });
});
