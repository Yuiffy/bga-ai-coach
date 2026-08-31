import type {
  LLMProvider,
  LLMRequest,
  LLMResponse,
} from "@bga-ai-coach/protocol";

import type { PrivateLLMSettings } from "./settings-store.js";

export class ProviderNotConfiguredError extends Error {
  constructor() {
    super(
      "AI provider is not configured. Add a Base URL and model in Settings.",
    );
    this.name = "ProviderNotConfiguredError";
  }
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly #settings: () => PrivateLLMSettings;
  readonly #fetch: typeof fetch;

  constructor(
    settings: () => PrivateLLMSettings,
    fetchImplementation: typeof fetch = fetch,
  ) {
    this.#settings = settings;
    this.#fetch = fetchImplementation;
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    const settings = this.#settings();
    if (!settings.baseUrl || !settings.model)
      throw new ProviderNotConfiguredError();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);
    try {
      const response = await this.#fetch(completionsUrl(settings.baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(settings.apiKey
            ? { authorization: `Bearer ${settings.apiKey}` }
            : {}),
        },
        body: JSON.stringify({
          model: request.model ?? settings.model,
          messages: request.messages,
          temperature: request.temperature ?? 0.2,
          ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = (await response.text()).slice(0, 1_000);
        throw new Error(
          `LLM provider returned HTTP ${response.status}: ${detail}`,
        );
      }

      const body = (await response.json()) as {
        model?: string;
        choices?: Array<{
          message?: { content?: string };
          finish_reason?: string;
        }>;
      };
      const choice = body.choices?.[0];
      const content = choice?.message?.content?.trim();
      if (!content)
        throw new Error("LLM provider returned no assistant content.");
      return {
        content,
        ...(body.model ? { model: body.model } : {}),
        ...(choice?.finish_reason
          ? { finishReason: choice.finish_reason }
          : {}),
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

function completionsUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/$/, "");
  if (path.endsWith("/v1/chat/completions")) return url.toString();
  url.pathname = path.endsWith("/v1")
    ? `${path}/chat/completions`
    : `${path}/v1/chat/completions`;
  return url.toString();
}
