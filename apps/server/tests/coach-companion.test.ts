import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenericContextStore } from "@bga-ai-coach/core";
import type { CoachAskRequest, LLMRequest } from "@bga-ai-coach/protocol";
import { RuleStore } from "@bga-ai-coach/rag";
import { CoachConversationStore } from "../src/services/coach-conversation-store.js";
import { CoachService } from "../src/services/coach-service.js";
import { OpenAICompatibleProvider } from "../src/services/llm-provider.js";
import { RuleDiscoveryService } from "../src/services/rule-discovery.js";

let rules: RuleStore;
let conversations: CoachConversationStore;
let contexts: GenericContextStore;
let providerRequests: LLMRequest[];
let coach: CoachService;
let answer: (request: LLMRequest) => Promise<{ content: string }>;
const identity = {
  platform: "bga" as const,
  gameSlug: "yro",
  tableId: "42",
  locale: "zh-CN",
};
const question: CoachAskRequest = {
  mode: "explain",
  identity,
  question: "Explain what happened",
};

function indexRules(version: string): void {
  rules.indexSource(
    { id: "rules", gameSlug: "yro", type: "manual", title: version },
    [
      {
        id: "r1",
        sourceId: "rules",
        gameSlug: "yro",
        title: "Recruit",
        headingPath: [],
        text: `Recruit one adventurer. ${version}`,
      },
    ],
  );
}

beforeEach(() => {
  rules = new RuleStore(":memory:");
  conversations = new CoachConversationStore(":memory:");
  contexts = new GenericContextStore();
  providerRequests = [];
  answer = async () => ({ content: "Recruit one adventurer. [R1]" });
  const discovery = new RuleDiscoveryService(rules);
  vi.spyOn(discovery, "discover").mockResolvedValue({
    gameSlug: "yro",
    status: "cached",
    chunkCount: 1,
  });
  coach = new CoachService({
    contexts,
    rules,
    discovery,
    conversations,
    provider: {
      chat: async (request) => {
        providerRequests.push(request);
        return answer(request);
      },
    },
    providerConfigured: () => true,
  });
  indexRules("v1");
});

afterEach(() => {
  rules.close();
  conversations.close();
});

describe("companion conversation semantics", () => {
  it("persists introduction metadata, visible actions and matching citations", async () => {
    contexts.ingest({
      identity,
      timestamp: 10,
      source: "dom",
      visibleAfter: {
        logs: [{ id: "log1", text: "Alice recruited" }],
        actions: [{ label: "Recruit", enabled: true }],
      },
      raw: { opponentHand: "MUST NOT REACH PROVIDER" },
    });
    const response = await coach.ask({
      ...question,
      narration: { kind: "introduction", detail: "normal", changes: [] },
    });
    expect(
      response.conversation.messages.every(
        (message) => message.narration?.kind === "introduction",
      ),
    ).toBe(true);
    expect(response.citations[0]).toMatchObject({ label: "R1", chunkId: "r1" });
    const prompt = providerRequests[0]!.messages.at(-1)!.content;
    expect(prompt).toContain("objective, end/scoring conditions");
    expect(prompt).toContain("Alice recruited");
    expect(prompt).toContain("PLAYER LOCALE: zh-CN");
    expect(prompt).not.toContain("MUST NOT REACH PROVIDER");
  });

  it("preserves prior conversation when discovery updates a rule bundle", async () => {
    const first = await coach.ask(question);
    indexRules("v2");
    const next = await coach.ask({
      ...question,
      conversationId: first.conversation.id,
    });
    expect(next.conversation.id).toBe(first.conversation.id);
    expect(next.conversation.messages).toHaveLength(4);
    expect(next.conversation.ruleBundle.version).not.toBe(
      first.conversation.ruleBundle.version,
    );
    expect(providerRequests[1]!.messages[1]!.content).toContain("v2");
  });

  it("does not persist an answer after interruption, even if the provider ignores cancellation", async () => {
    const first = await coach.ask(question);
    const controller = new AbortController();
    answer = async () => {
      controller.abort();
      return { content: "Late explanation" };
    };
    await expect(
      coach.ask(
        { ...question, conversationId: first.conversation.id },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(coach.getConversation(first.conversation.id)?.messages).toHaveLength(
      2,
    );
    expect(providerRequests.at(-1)!.signal).toBe(controller.signal);
  });

  it("bounds automatic history without sending old state snapshots again", async () => {
    let id: string | undefined;
    for (let index = 0; index < 22; index++) {
      contexts.ingest({
        identity,
        source: "dom",
        timestamp: index,
        visibleAfter: { text: `Snapshot ${index} ${"x".repeat(10_000)}` },
      });
      const response = await coach.ask({
        ...question,
        conversationId: id,
        narration: {
          kind: "update",
          detail: "brief",
          changes: [`Action ${index}`],
        },
      });
      id = response.conversation.id;
    }
    const request = providerRequests.at(-1)!;
    expect(request.maxTokens).toBe(240);
    expect(request.messages.length).toBeLessThanOrEqual(35);
    expect(
      request.messages
        .slice(2, -1)
        .map((message) => message.content)
        .join(" "),
    ).not.toContain("Snapshot");
    expect(coach.getConversation(id!)?.messages).toHaveLength(44);
  });
});

it("propagates user cancellation to the provider HTTP request", async () => {
  const controller = new AbortController();
  const provider = new OpenAICompatibleProvider(
    () => ({ baseUrl: "http://localhost:11434", model: "test", apiKey: "" }),
    async (_input, init) => {
      expect(init?.signal?.aborted).toBe(false);
      controller.abort();
      expect(init?.signal?.aborted).toBe(true);
      throw new DOMException("Cancelled", "AbortError");
    },
  );
  await expect(
    provider.chat({ messages: [], signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
});
