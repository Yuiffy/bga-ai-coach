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
    const started = await capture.start(identity);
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
    const manifestPath = join(stopped.directory!, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      status: string;
    };
    expect(manifest.status).toBe("complete");
    const event = JSON.parse(
      await readFile(join(stopped.directory!, "events", "000001.json"), "utf8"),
    ) as { changedVisibleFields: unknown[] };
    expect(event.changedVisibleFields).toEqual([
      { key: "round", before: 1, after: 2 },
    ]);

    const mods = new ModRegistry();
    mods.register(arnakMod);
    const replay = new ReplayService(directory, mods);
    expect(started.sessionId).toBeTruthy();
    const initial = await replay.load("arnak", started.sessionId!);
    expect(initial).toMatchObject({ index: 0, total: 1 });
    expect(replay.step()).toMatchObject({ index: 1, modState: { round: 2 } });
  });
});
