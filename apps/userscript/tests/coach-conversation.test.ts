import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CoachAskRequest,
  CoachConversation,
  GameIdentity,
  GenericGameContext,
} from "@bga-ai-coach/protocol";

// Only the panel's event and rendering surface is needed for these lifecycle tests.
class PanelElement extends EventTarget {
  children: PanelElement[] = [];
  dataset: Record<string, string> = {};
  textContent = "";
  value = "";
  disabled = false;
  hidden = false;
  checked = false;
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  focus = vi.fn();
  setAttribute = vi.fn();
  toggleAttribute = vi.fn();
  querySelectorAll = () => [];
  attachShadow = () => ({
    querySelector: (selector: string) =>
      elements[selector] ?? (elements[selector] = new PanelElement()),
    querySelectorAll: () => [],
  });

  get childElementCount(): number {
    return this.children.length;
  }

  append(...children: PanelElement[]): void {
    this.children.push(...children);
  }
  appendChild(child: PanelElement): PanelElement {
    this.children.push(child);
    return child;
  }

  replaceChildren(): void {
    this.children = [];
  }
}

interface LocalRequest {
  abort?: ReturnType<typeof vi.fn>;
  url: string;
  data?: string;
  onload(response: { status: number; responseText: string }): void;
}

const identity: GameIdentity = {
  platform: "bga",
  gameSlug: "clansofcaledonia",
  tableId: "900205496",
};
let elements: Record<string, PanelElement>;
let requests: LocalRequest[];
let storage: Map<string, string>;
let globals: Record<string, string>;
let serverContext: GenericGameContext | undefined;

function storageKey(value = identity): string {
  return `bga-ai-coach:conversation:${value.gameSlug}:${value.tableId ?? "-"}`;
}

function storedConversation(
  scope = identity,
  id = "saved-conversation",
): CoachConversation {
  return {
    id,
    identity: scope,
    ruleBundle: {
      version: "rules-v1",
      sourceCount: 1,
      chunkCount: 1,
      characterCount: 100,
    },
    messages: [{ id: "answer", role: "assistant", content: id, createdAt: 1 }],
    createdAt: 1,
    updatedAt: 1,
  };
}

function reply(request: LocalRequest, body: unknown, status = 200): void {
  request.onload({ status, responseText: JSON.stringify(body) });
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

async function boot(): Promise<void> {
  await import("../src/main.js");
  await flush();
}

async function send(question = "Explain the current state"): Promise<void> {
  elements.textarea!.value = question;
  elements[".ask"]!.dispatchEvent(new Event("click"));
  await flush();
}

function askRequests(): LocalRequest[] {
  return requests.filter((request) => request.url.endsWith("/api/coach/ask"));
}

function lastAsk(): CoachAskRequest {
  return JSON.parse(askRequests().at(-1)!.data!) as CoachAskRequest;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  requests = [];
  storage = new Map();
  globals = { game_name: identity.gameSlug };
  serverContext = undefined;
  elements = Object.fromEntries(
    [
      ".launcher",
      ".panel",
      ".close",
      ".new-conversation",
      ".status",
      ".game",
      ".thread",
      ".error",
      "textarea",
      ".ask",
    ].map((selector) => [selector, new PanelElement()]),
  );
  const page = {
    fetch: vi.fn(),
    XMLHttpRequest: class {
      open() {}
      send() {}
    },
    g_gamedatas: globals,
    setTimeout,
    clearTimeout,
    setInterval,
  };
  vi.stubGlobal("window", { ...page, top: page, self: page });
  vi.stubGlobal("unsafeWindow", undefined);
  vi.stubGlobal(
    "location",
    new URL(
      `https://boardgamearena.com/archive/replay/260812-1015/?table=${identity.tableId}`,
    ),
  );
  const documentEvents = new EventTarget();
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: documentEvents.addEventListener.bind(documentEvents),
    dispatchEvent: documentEvents.dispatchEvent.bind(documentEvents),
    readyState: "complete",
    title: "Clans of Caledonia",
    body: new PanelElement(),
    documentElement: new PanelElement(),
    getElementById: () => undefined,
    querySelector: () => undefined,
    querySelectorAll: () => [],
    createElement: () => new PanelElement(),
    createElementNS: () => new PanelElement(),
  });
  vi.stubGlobal("navigator", { language: "en" });
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("GM", {
    xmlHttpRequest(request: LocalRequest) {
      requests.push(request);
      request.abort = vi.fn();
      if (request.url.endsWith("/api/status"))
        reply(request, {
          ai: { baseUrl: "http://localhost:11434", model: "test" },
        });
      else if (request.url.includes("/api/context/table"))
        reply(request, { context: serverContext ?? null });
      else if (!request.url.includes("/api/coach/"))
        reply(request, { context: serverContext });
      return { abort: request.abort };
    },
  });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("userscript conversation scope", () => {
  it("restores matching history before allowing the next turn", async () => {
    storage.set(storageKey(), "saved-conversation");
    await boot();
    await send();
    expect(askRequests()).toHaveLength(0);

    const restore = requests.find((request) =>
      request.url.includes("/conversations/"),
    )!;
    reply(restore, storedConversation({ ...identity, playerId: "84047123" }));
    await flush();
    await send();

    expect(lastAsk().conversationId).toBe("saved-conversation");
    expect(storage.get(storageKey())).toBe("saved-conversation");
  });

  it("allows a new turn when the saved conversation no longer exists", async () => {
    storage.set(storageKey(), "missing-conversation");
    await boot();
    const restore = requests.find((request) =>
      request.url.includes("/conversations/"),
    )!;
    reply(restore, { error: "Conversation not found." }, 404);
    await flush();
    await send();

    expect(storage.has(storageKey())).toBe(false);
    expect(lastAsk().conversationId).toBeUndefined();
  });

  it.each([
    { ...identity, gameSlug: "archive" },
    { ...identity, tableId: "another-table" },
  ])("discards a cached conversation for another scope: %j", async (scope) => {
    storage.set(storageKey(), "wrong-conversation");
    await boot();
    const restore = requests.find((request) =>
      request.url.includes("/conversations/"),
    )!;
    reply(restore, storedConversation(scope, "wrong-conversation"));
    await flush();

    expect(storage.has(storageKey())).toBe(false);
    await send();
    expect(lastAsk().conversationId).toBeUndefined();
    expect(lastAsk().identity).toMatchObject(identity);
  });

  it("does not attach a late answer to a newly detected game", async () => {
    await boot();
    await send();
    globals.game_name = "yro";
    await vi.advanceTimersByTimeAsync(4_000);
    reply(askRequests()[0]!, { conversation: storedConversation() });
    await flush();

    expect(storage.has(storageKey({ ...identity, gameSlug: "yro" }))).toBe(
      false,
    );
    await send();
    expect(lastAsk().identity.gameSlug).toBe("yro");
    expect(lastAsk().conversationId).toBeUndefined();
  });

  it("keeps the pending turn when only the player identity becomes available", async () => {
    await boot();
    await send();
    globals.player_id = "84047123";
    await vi.advanceTimersByTimeAsync(4_000);

    expect(elements[".thread"]!.childElementCount).toBe(2);
    expect(elements[".ask"]!.disabled).toBe(true);
    reply(askRequests()[0]!, { conversation: storedConversation() });
    await flush();
    await send();
    expect(lastAsk().conversationId).toBe("saved-conversation");
    expect(lastAsk().identity.playerId).toBe("84047123");
  });

  it("ignores a pending restore after starting a new conversation", async () => {
    storage.set(storageKey(), "saved-conversation");
    await boot();
    const restore = requests.find((request) =>
      request.url.includes("/conversations/"),
    )!;
    elements[".new-conversation"]!.dispatchEvent(new Event("click"));
    reply(restore, storedConversation());
    await flush();
    await send();

    expect(lastAsk().conversationId).toBeUndefined();
  });

  it("does not let an old answer finish a newer pending turn", async () => {
    await boot();
    await send("First question");
    elements[".new-conversation"]!.dispatchEvent(new Event("click"));
    await send("Second question");
    reply(askRequests()[0]!, { conversation: storedConversation() });
    await flush();

    expect(storage.has(storageKey())).toBe(false);
    expect(elements[".ask"]!.disabled).toBe(true);
    expect(elements[".thread"]!.childElementCount).toBe(2);
    reply(askRequests()[1]!, {
      conversation: storedConversation(identity, "new-conversation"),
    });
    await flush();
    expect(storage.get(storageKey())).toBe("new-conversation");
    expect(elements[".ask"]!.disabled).toBe(false);
  });

  it("sends only one request while a turn is pending", async () => {
    await boot();
    await send();
    await send("Duplicate question");

    expect(askRequests()).toHaveLength(1);
  });

  it("keeps an old failure out of a newer conversation", async () => {
    await boot();
    await send("Old question");
    elements[".new-conversation"]!.dispatchEvent(new Event("click"));
    elements.textarea!.value = "New draft";
    reply(askRequests()[0]!, { error: "Old request failed." }, 500);
    await flush();

    expect(elements.textarea!.value).toBe("New draft");
    expect(elements[".error"]!.hidden).toBe(true);
    expect(elements[".ask"]!.disabled).toBe(false);
  });

  it("retries a failed restore before allowing another question", async () => {
    storage.set(storageKey(), "saved-conversation");
    await boot();
    const restore = requests.find((request) =>
      request.url.includes("/conversations/"),
    )!;
    reply(restore, { error: "Temporarily unavailable" }, 503);
    await flush();
    await send();
    expect(askRequests()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(3_000);
    const retry = requests
      .filter((request) => request.url.includes("/conversations/"))
      .at(-1)!;
    expect(retry).not.toBe(restore);
    reply(retry, storedConversation());
    await flush();
    await send();
    expect(lastAsk().conversationId).toBe("saved-conversation");
  });

  it("keeps a player-requested answer running when the tab is hidden", async () => {
    await boot();
    await send();
    Object.defineProperty(document, "visibilityState", { value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(askRequests()[0]!.abort).not.toHaveBeenCalled();
  });
});

describe("automatic companion lifecycle", () => {
  function enableAuto(): void {
    storage.set("bga-ai-coach:preferences:v1", JSON.stringify({ auto: true }));
    serverContext = {
      identity,
      visiblePage: { text: "Round 1", fields: { round: 1 } },
      recentEvents: [],
    };
  }

  it("is opt-in and remains quiet without the toggle", async () => {
    await boot();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(askRequests()).toHaveLength(0);
  });

  it("introduces a table once and leaves the composer available", async () => {
    enableAuto();
    await boot();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(lastAsk().narration?.kind).toBe("introduction");
    expect(elements[".ask"]!.disabled).toBe(false);
    const restored = storedConversation();
    restored.messages[0]!.narration = lastAsk().narration;
    reply(askRequests()[0]!, { conversation: restored });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(askRequests()).toHaveLength(1);
  });

  it("aborts automatic output immediately for a player question and ignores its late reply", async () => {
    enableAuto();
    await boot();
    await vi.advanceTimersByTimeAsync(3_000);
    const automatic = askRequests()[0]!;
    elements.textarea!.value = "Why does this cost two coins?";
    elements.textarea!.dispatchEvent(new Event("input"));
    expect(automatic.abort).toHaveBeenCalledOnce();
    await send("Why does this cost two coins?");
    expect(lastAsk().narration).toBeUndefined();
    reply(automatic, {
      conversation: storedConversation(identity, "late-auto"),
    });
    await flush();
    expect(storage.has(storageKey())).toBe(false);
    expect(elements[".ask"]!.disabled).toBe(true);
  });

  it("restores an introduction and explains new public actions", async () => {
    enableAuto();
    storage.set(storageKey(), "saved-conversation");
    await boot();
    const restore = requests.find((request) =>
      request.url.includes("/conversations/"),
    )!;
    const history = storedConversation();
    history.messages[0]!.narration = {
      kind: "introduction",
      detail: "normal",
      changes: [],
    };
    reply(restore, history);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(askRequests()).toHaveLength(0);
    serverContext = {
      ...serverContext!,
      visiblePage: {
        text: "Round 1",
        fields: { round: 1 },
        logs: [{ id: "1", text: "Alice gained two coins" }],
      },
    };
    await vi.advanceTimersByTimeAsync(5_000);
    expect(lastAsk().narration).toMatchObject({
      kind: "update",
      changes: ["Visible log: Alice gained two coins"],
    });
    expect(lastAsk().conversationId).toBe("saved-conversation");
  });

  it("backs off after failure instead of retrying every polling cycle", async () => {
    enableAuto();
    await boot();
    await vi.advanceTimersByTimeAsync(3_000);
    reply(askRequests()[0]!, { error: "Provider busy" }, 500);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(askRequests()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(askRequests()).toHaveLength(2);
  });

  it("pauses automatic generation when the tab becomes hidden", async () => {
    enableAuto();
    await boot();
    await vi.advanceTimersByTimeAsync(3_000);
    Object.defineProperty(document, "visibilityState", { value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(askRequests()[0]!.abort).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(askRequests()).toHaveLength(1);
  });
});
