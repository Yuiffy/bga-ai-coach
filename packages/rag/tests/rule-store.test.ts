import { afterEach, describe, expect, it } from "vitest";

import type { RuleChunk, RulesSource } from "@bga-ai-coach/protocol";

import { RuleStore } from "../src/index.js";

let store: RuleStore | undefined;

afterEach(() => store?.close());

describe("Rule bundle storage", () => {
  it("lists every chunk for one game in source order", () => {
    store = new RuleStore(":memory:");
    const source: RulesSource = {
      id: "rules-a",
      gameSlug: "sample",
      type: "manual",
      title: "Sample Rules",
    };
    const chunks: RuleChunk[] = [
      {
        id: "chunk-worker",
        gameSlug: "sample",
        sourceId: source.id,
        title: "Workers",
        headingPath: ["Actions", "Workers"],
        text: "Place a worker on an unoccupied site to resolve that site effect.",
      },
      {
        id: "chunk-cards",
        gameSlug: "sample",
        sourceId: source.id,
        title: "Cards",
        headingPath: ["Cards"],
        text: "Draw cards until the hand limit is reached.",
      },
    ];
    store.indexSource(source, chunks);
    store.indexSource({ ...source, id: "other-rules", gameSlug: "other" }, [
      {
        ...chunks[0]!,
        id: "other-worker",
        gameSlug: "other",
        sourceId: "other-rules",
      },
    ]);

    const results = store.listChunks("sample");

    expect(results.map((result) => result.id)).toEqual([
      "chunk-worker",
      "chunk-cards",
    ]);
    expect(store.status("sample")).toMatchObject({
      sourceCount: 1,
      chunkCount: 2,
      status: "ready",
    });
  });

  it("returns an empty bundle for an unknown game", () => {
    store = new RuleStore(":memory:");
    expect(store.listChunks("sample")).toEqual([]);
  });
});
