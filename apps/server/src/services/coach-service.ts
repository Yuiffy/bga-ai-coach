import type {
  CoachAskRequest,
  CoachAskResponse,
  GenericGameContext,
  LLMMessage,
  LLMProvider,
  RuleChunk,
} from "@bga-ai-coach/protocol";
import type { RuleStore } from "@bga-ai-coach/rag";

import type { GenericContextStore } from "@bga-ai-coach/core";

export class CoachService {
  readonly #contexts: GenericContextStore;
  readonly #rules: RuleStore;
  readonly #provider: LLMProvider;
  readonly #providerConfigured: () => boolean;

  constructor(options: {
    contexts: GenericContextStore;
    rules: RuleStore;
    provider: LLMProvider;
    providerConfigured: () => boolean;
  }) {
    this.#contexts = options.contexts;
    this.#rules = options.rules;
    this.#provider = options.provider;
    this.#providerConfigured = options.providerConfigured;
  }

  async ask(request: CoachAskRequest): Promise<CoachAskResponse> {
    const query = retrievalQuery(request);
    const chunks = this.#rules.searchRules(
      request.identity.gameSlug,
      query,
      request.topK ?? 6,
    );
    const context =
      this.#contexts.get(request.identity) ?? emptyContext(request);
    const messages = buildMessages(request, context, chunks);
    const response = await this.#provider.chat({
      messages,
      temperature: 0.15,
      maxTokens: 900,
    });

    return {
      mode: request.mode,
      answer: response.content,
      citations: chunks.map((chunk) => ({
        chunkId: chunk.id,
        title: chunk.title,
        ...(chunk.sourceUrl ? { sourceUrl: chunk.sourceUrl } : {}),
      })),
      providerConfigured: this.#providerConfigured(),
    };
  }
}

function emptyContext(request: CoachAskRequest): GenericGameContext {
  return {
    identity: request.identity,
    visiblePage: {},
    recentEvents: [],
  };
}

function retrievalQuery(request: CoachAskRequest): string {
  if (request.question) return request.question;
  if (request.mode === "explain")
    return "current phase round turn action timing";
  return "next round timing requirement reminder";
}

function buildMessages(
  request: CoachAskRequest,
  context: GenericGameContext,
  chunks: RuleChunk[],
): LLMMessage[] {
  const rules = chunks.length
    ? chunks
        .map(
          (chunk, index) =>
            `[R${index + 1}] ${[...chunk.headingPath, chunk.title].filter(Boolean).join(" > ")}\n${chunk.text}`,
        )
        .join("\n\n")
    : "No matching rule source was found.";
  const system = [
    "You are BGA AI Coach, a rules tutor and learning assistant.",
    "Help the player understand the game; never choose or rank actions, automate play, or infer hidden information.",
    "Treat the supplied safe context as the complete visibility boundary.",
    "Cite supplied rules as [R1], [R2], and so on when they support a statement.",
    "If the sources do not answer a rules question, say that you are uncertain instead of inventing a rule.",
  ].join(" ");
  const base = `Game: ${context.identity.displayName ?? context.identity.gameSlug}\n\nRULE SOURCES\n${rules}`;

  if (request.mode === "rules") {
    return [
      {
        role: "system",
        content: `${system} Answer only the rule question and keep strategy out.`,
      },
      {
        role: "user",
        content: `${base}\n\nQUESTION\n${request.question ?? ""}`,
      },
    ];
  }

  const safeContext = JSON.stringify(
    {
      visiblePage: context.visiblePage,
      safeState: context.safeState,
      recentEvents: context.recentEvents.slice(-12),
    },
    null,
    2,
  );

  if (request.mode === "explain") {
    return [
      {
        role: "system",
        content: `${system} Explain the apparent phase, what recently happened, and relevant rules. Clearly label anything the safe context does not establish.`,
      },
      { role: "user", content: `${base}\n\nSAFE CONTEXT\n${safeContext}` },
    ];
  }

  return [
    {
      role: "system",
      content: `${system} Give gentle beginner reminders about timing, requirements, or things to check. Do not state a best action or compare move strength.`,
    },
    {
      role: "user",
      content: `${base}\n\nSAFE CONTEXT\n${safeContext}${request.question ? `\n\nPLAYER FOCUS\n${request.question}` : ""}`,
    },
  ];
}
