import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CoachConversationStore } from "../src/services/coach-conversation-store.js";

let directory: string | undefined;
let store: CoachConversationStore | undefined;

afterEach(async () => {
  store?.close();
  store = undefined;
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe("CoachConversationStore", () => {
  it("restores completed conversations after reopening the database", async () => {
    directory = await mkdtemp(join(tmpdir(), "bga-coach-conversation-"));
    const databasePath = join(directory, "coach.sqlite");
    store = new CoachConversationStore(databasePath);
    store.create({
      id: "conversation-1",
      identity: {
        platform: "bga",
        gameSlug: "yro",
        tableId: "42",
        locale: "zh-cn",
      },
      ruleBundle: {
        version: "rules-v1",
        sourceCount: 1,
        chunkCount: 5,
        characterCount: 2_400,
      },
      createdAt: 100,
    });
    store.appendTurn("conversation-1", {
      id: "turn-1",
      mode: "rules",
      question: "什么时候结束？",
      userPrompt: "PLAYER MESSAGE\n什么时候结束？",
      answer: "达到终局条件后结束。[R1]",
      citations: [{ chunkId: "chunk-1", title: "End of Game" }],
      createdAt: 200,
    });
    store.close();

    store = new CoachConversationStore(databasePath);
    const restored = store.get("conversation-1");

    expect(restored).toMatchObject({
      id: "conversation-1",
      identity: { gameSlug: "yro", tableId: "42" },
      ruleBundle: { version: "rules-v1", chunkCount: 5 },
      createdAt: 100,
      updatedAt: 200,
    });
    expect(restored?.turns).toEqual([
      expect.objectContaining({
        id: "turn-1",
        question: "什么时候结束？",
        answer: "达到终局条件后结束。[R1]",
      }),
    ]);
  });
});
