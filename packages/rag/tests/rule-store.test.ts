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

  it("places complete PDF rules before BGA summaries", () => {
    store = new RuleStore(":memory:");
    const summary: RulesSource = {
      id: "auto:summary",
      gameSlug: "sample",
      type: "bga-gamehelp",
      title: "BGA Help",
    };
    const pdf: RulesSource = {
      id: "local:pdf",
      gameSlug: "sample",
      type: "official-pdf",
      title: "Official Rulebook",
    };
    store.indexSource(summary, [
      {
        id: "summary-chunk",
        gameSlug: "sample",
        sourceId: summary.id,
        title: "Summary",
        headingPath: [],
        text: "A short summary of the combat phase.",
      },
    ]);
    store.indexSource(pdf, [
      {
        id: "pdf-chunk",
        gameSlug: "sample",
        sourceId: pdf.id,
        title: "Page 5",
        headingPath: ["Official Rulebook", "Page 5"],
        text: "The complete combat rule from the official rulebook.",
      },
    ]);

    expect(store.listChunks("sample").map((chunk) => chunk.sourceId)).toEqual([
      pdf.id,
      summary.id,
    ]);
  });
});
