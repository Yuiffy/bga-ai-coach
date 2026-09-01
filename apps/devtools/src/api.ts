import type {
  CoachAskRequest,
  CoachAskResponse,
  CoachConversation,
  PublicLLMSettings,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";

import type {
  CaptureStatus,
  EventsResponse,
  ModsResponse,
  ReplayFrame,
  RulesResponse,
  ServerStatus,
  SessionsResponse,
} from "./types";

const API_BASE = import.meta.env.VITE_COACH_API ?? "http://127.0.0.1:43127";

export const api = {
  status: () => request<ServerStatus>("/api/status"),
  context: () =>
    request<{ latest?: ServerStatus["latestContext"]; contexts: unknown[] }>(
      "/api/context",
    ),
  events: () => request<EventsResponse>("/api/events"),
  rules: (gameSlug: string) =>
    request<RulesResponse>(`/api/games/${encodeURIComponent(gameSlug)}/rules`),
  discoverRules: (
    identity: NonNullable<ServerStatus["latestContext"]>["identity"],
    visiblePage?: VisiblePageSnapshot,
  ) =>
    request("/api/rules/discover", {
      method: "POST",
      body: { identity, visiblePage },
    }),
  coachConversation: (id: string) =>
    request<CoachConversation>(
      `/api/coach/conversations/${encodeURIComponent(id)}`,
    ),
  askCoach: (body: CoachAskRequest) =>
    request<CoachAskResponse>("/api/coach/ask", { method: "POST", body }),
  captureStart: () =>
    request<CaptureStatus>("/api/capture/start", {
      method: "POST",
      body: {},
    }),
  captureStop: () =>
    request<CaptureStatus>("/api/capture/stop", { method: "POST" }),
  captureExport: () =>
    request<{
      sessionDirectory?: string;
      sessionDirectories: string[];
      message: string;
    }>("/api/capture/export"),
  sessions: () => request<SessionsResponse>("/api/capture/sessions"),
  replayLoad: (gameSlug: string, sessionId: string) =>
    request<{ frame: ReplayFrame }>("/api/replay/load", {
      method: "POST",
      body: { gameSlug, sessionId },
    }),
  replayStep: () =>
    request<ReplayFrame>("/api/replay/step", { method: "POST" }),
  replayReset: () =>
    request<ReplayFrame>("/api/replay/reset", { method: "POST" }),
  mods: () => request<ModsResponse>("/api/mods"),
  settings: () => request<PublicLLMSettings>("/api/settings/llm"),
  saveSettings: (body: {
    baseUrl: string;
    model: string;
    apiKey?: string;
    clearApiKey?: boolean;
  }) =>
    request<PublicLLMSettings>("/api/settings/llm", { method: "PUT", body }),
};

export function statusWebSocket(onEvent: () => void): () => void {
  const wsBase = API_BASE.replace(/^http/, "ws");
  let socket: WebSocket | undefined;
  try {
    socket = new WebSocket(`${wsBase}/api/ws`);
    socket.addEventListener("message", onEvent);
  } catch {
    return () => undefined;
  }
  return () => socket?.close();
}

async function request<T = unknown>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT"; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? "GET",
    headers: { "content-type": "application/json" },
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const message =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : `Local server returned HTTP ${response.status}.`;
    throw new Error(message);
  }
  return body as T;
}
