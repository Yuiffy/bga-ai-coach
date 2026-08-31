import { describe, expect, it } from "vitest";

import type { CapturedEvent, GenericGameContext } from "@bga-ai-coach/protocol";

import { ReplayEngine } from "../src/index.js";

const initialSafe: GenericGameContext = {
  identity: { platform: "bga", gameSlug: "sample" },
  visiblePage: { fields: { round: 1 } },
  recentEvents: [],
};

const events: CapturedEvent[] = [
  {
    id: "event-1",
    identity: initialSafe.identity,
    timestamp: 1,
    source: "dom",
    safe: { ...initialSafe, visiblePage: { fields: { round: 2 } } },
  },
  {
    id: "event-2",
    identity: initialSafe.identity,
    timestamp: 2,
    source: "dom",
    safe: { ...initialSafe, visiblePage: { fields: { round: 3 } } },
  },
];

describe("Replay engine", () => {
  it("steps deterministically and resets to initial safe state", () => {
    const replay = new ReplayEngine<number>({
      initialSafe,
      events,
      reduceMod: (previous) => (previous ?? 0) + 1,
    });

    expect(replay.current()).toMatchObject({
      index: 0,
      total: 2,
      safeState: initialSafe,
    });
    expect(replay.step()).toMatchObject({ index: 1, modState: 1 });
    expect(replay.step()).toMatchObject({ index: 2, modState: 2 });
    expect(replay.step()).toMatchObject({ index: 2, modState: 2 });
    expect(replay.reset()).toMatchObject({ index: 0, safeState: initialSafe });
  });
});
