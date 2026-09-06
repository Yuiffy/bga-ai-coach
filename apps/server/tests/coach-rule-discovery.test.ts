import { afterEach, describe, expect, it, vi } from "vitest";

import { GenericContextStore } from "@bga-ai-coach/core";
import type { LLMProvider, LLMRequest } from "@bga-ai-coach/protocol";
import { RuleStore } from "@bga-ai-coach/rag";

import { CoachConversationStore } from "../src/services/coach-conversation-store.js";
import { CoachService } from "../src/services/coach-service.js";
import { RuleDiscoveryService } from "../src/services/rule-discovery.js";

let rules: RuleStore | undefined;
let conversations: CoachConversationStore | undefined;

afterEach(() => {
  rules?.close();
  conversations?.close();
  rules = undefined;
  conversations = undefined;
});

describe("Coach full-rule conversations", () => {
  it("sends the complete rule bundle for a Chinese question and reuses the stable prefix", async () => {
    rules = new RuleStore(":memory:");
    conversations = new CoachConversationStore(":memory:");
    const fetchImplementation: typeof fetch = async () =>
      new Response(
        `<main>
          <h1>Gameplay</h1>
          <p>${"Recruit one adventurer and resolve its action. ".repeat(12)}</p>
          <h1>End of Game</h1>
          <p>${"The game ends after a player recruits nine adventurers. ".repeat(10)}</p>
        </main>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    const discovery = new RuleDiscoveryService(rules, {
      fetchImplementation,
    });
    const providerRequests: LLMRequest[] = [];
    const provider: LLMProvider = {
      chat: vi.fn(async (request) => {
        providerRequests.push(request);
        return {
          content:
            providerRequests.length === 1
              ? "达到九名冒险者后结束。[R2]"
              : "招募时结算效果。[R1]",
        };
      }),
    };
    const coach = new CoachService({
      contexts: new GenericContextStore(),
      rules,
      discovery,
      conversations,
      provider,
      providerConfigured: () => true,
    });

    const first = await coach.ask({
      mode: "rules",
      identity: { platform: "bga", gameSlug: "yro", tableId: "42" },
      question: "九名冒险者会怎样结束游戏？",
    });

    expect(rules.status("yro").status).toBe("ready");
    expect(first.conversation.ruleBundle.chunkCount).toBe(2);
    expect(first.citations.map((citation) => citation.title)).toEqual([
      "End of Game",
    ]);
    expect(providerRequests[0]?.messages[1]?.content).toContain(
      "Recruit one adventurer",
    );
    expect(providerRequests[0]?.messages[1]?.content).toContain(
      "The game ends after a player recruits nine adventurers",
    );
    expect(providerRequests[0]?.messages[1]?.content).toContain(
      "coverage may be partial",
    );
    expect(providerRequests[0]?.messages[1]?.content).toContain(
      "Source: https://boardgamearena.com/gamepanel?game=yro",
    );
    expect(providerRequests[0]?.messages.at(-1)?.content).toContain(
      "九名冒险者会怎样结束游戏？",
    );

    const second = await coach.ask({
      mode: "explain",
      identity: { platform: "bga", gameSlug: "yro", tableId: "42" },
      question: "那招募效果何时结算？",
      conversationId: first.conversation.id,
    });

    expect(providerRequests[1]?.messages.slice(0, 2)).toEqual(
      providerRequests[0]?.messages.slice(0, 2),
    );
    expect(providerRequests[1]?.messages).toHaveLength(5);
    expect(second.conversation.messages).toHaveLength(4);
    expect(second.conversation.id).toBe(first.conversation.id);
  });
});
