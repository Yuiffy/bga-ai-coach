import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { GenericContextStore, ModRegistry } from "@bga-ai-coach/core";
import arnakMod from "@bga-ai-coach/mod-arnak";
import yroMod from "@bga-ai-coach/mod-yro";
import {
  CoachAskRequestSchema,
  GameIdentitySchema,
  ObservedEventEnvelopeSchema,
  VisiblePageSnapshotSchema,
} from "@bga-ai-coach/protocol";
import { RuleStore } from "@bga-ai-coach/rag";

import type { ServerConfig } from "./config.js";
import { CaptureService } from "./services/capture-service.js";
import { CoachConversationStore } from "./services/coach-conversation-store.js";
import {
  CoachService,
  ConversationNotFoundError,
  ConversationScopeError,
} from "./services/coach-service.js";
import {
  OpenAICompatibleProvider,
  ProviderNotConfiguredError,
} from "./services/llm-provider.js";
import { ReplayService } from "./services/replay-service.js";
import { RuleDiscoveryService } from "./services/rule-discovery.js";
import { SettingsStore } from "./services/settings-store.js";

const VERSION = "0.1.0";

export interface CoachServer {
  app: FastifyInstance;
  close(): Promise<void>;
}

export async function createCoachServer(
  config: ServerConfig,
): Promise<CoachServer> {
  const app = Fastify({
    logger: process.env.NODE_ENV !== "test",
    bodyLimit: 3_000_000,
    requestTimeout: 60_000,
  });
  const startedAt = Date.now();
  const rules = new RuleStore(config.databasePath);
  const settings = new SettingsStore(config.databasePath);
  const conversations = new CoachConversationStore(config.databasePath);
  const contexts = new GenericContextStore();
  const mods = new ModRegistry();
  mods.register(arnakMod);
  mods.register(yroMod);
  const capture = new CaptureService(config.sessionsDirectory);
  const replay = new ReplayService(config.sessionsDirectory, mods);
  const discovery = new RuleDiscoveryService(rules, {
    sourcesForGame: (gameSlug) => mods.find(gameSlug)?.rules?.sources ?? [],
  });
  const provider = new OpenAICompatibleProvider(() => settings.getPrivate());
  const coach = new CoachService({
    contexts,
    rules,
    discovery,
    conversations,
    provider,
    providerConfigured: () => {
      const value = settings.getPrivate();
      return Boolean(value.baseUrl && value.model);
    },
  });

  await app.register(cors, {
    origin(origin, callback) {
      callback(null, isAllowedOrigin(origin));
    },
    methods: ["GET", "POST", "PUT", "OPTIONS"],
    allowedHeaders: ["content-type"],
  });
  await app.register(websocket);

  const sockets = new Set<{ readyState: number; send(data: string): void }>();
  const publicStatus = () => {
    const latest = contexts.latest();
    const currentMod = latest ? mods.find(latest.identity.gameSlug) : undefined;
    const modState = latest
      ? mods.getState(latest.identity.gameSlug, latest.identity.tableId)
      : undefined;
    return {
      version: VERSION,
      startedAt,
      connection: latest ? "connected" : "waiting",
      contextCount: contexts.list().length,
      latestContext: latest,
      rules: latest ? rules.status(latest.identity.gameSlug) : undefined,
      currentMod: currentMod
        ? {
            manifest: currentMod.manifest,
            capabilities: capabilities(currentMod),
            state: modState?.state,
            unknownFields: modState?.unknownFields ?? [],
            eventSummaries: modState?.eventSummaries ?? [],
          }
        : undefined,
      capture: capture.status(),
      replay: replay.info(),
      ai: settings.getPublic(),
      observation: {
        rawForGameSlugs: mods
          .list()
          .filter((mod) => mod.parser?.requiresRawObservation === true)
          .map((mod) => mod.manifest.gameSlug),
      },
      privacy: {
        localOnly: isLoopback(config.host),
        rawPersistence: capture.status().active,
        rawLocalParsing: currentMod?.parser?.requiresRawObservation === true,
      },
    };
  };
  const broadcast = (type: string, payload: unknown) => {
    const message = JSON.stringify({ type, payload });
    for (const socket of sockets) {
      if (socket.readyState === 1) socket.send(message);
    }
  };

  app.get("/healthz", async () => ({ ok: true, version: VERSION }));
  app.get("/userscript/bga-ai-coach.user.js", async (_request, reply) => {
    try {
      const script = await readFile(
        join(config.projectRoot, "apps/userscript/dist/bga-ai-coach.user.js"),
        "utf8",
      );
      return reply
        .header("cache-control", "no-store")
        .type("application/javascript; charset=utf-8")
        .send(script);
    } catch {
      return reply
        .code(404)
        .send({ error: "Build the userscript with pnpm build first." });
    }
  });
  app.get("/api/status", async () => publicStatus());

  app.get("/api/ws", { websocket: true }, (socket) => {
    sockets.add(socket);
    socket.send(JSON.stringify({ type: "status", payload: publicStatus() }));
    socket.on("close", () => sockets.delete(socket));
  });

  app.post("/api/events", async (request, reply) => {
    const parsed = ObservedEventEnvelopeSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));

    let context = contexts.ingest(parsed.data);
    const latestEvent = context.recentEvents.at(-1);
    const modState = latestEvent
      ? mods.apply(context, latestEvent, parsed.data)
      : undefined;
    if (latestEvent && modState?.eventSummaries.length) {
      context =
        contexts.setEventSummary(
          context.identity,
          latestEvent.id,
          modState.eventSummaries.slice(-6).join(" | "),
        ) ?? context;
    }
    if (modState?.visibilityClaims.length) {
      context =
        contexts.setVisibilityClaims(
          context.identity,
          modState.visibilityClaims,
        ) ?? context;
    }
    await capture.record(parsed.data, context, modState?.state);

    if (
      parsed.data.source === "initial" ||
      rules.status(context.identity.gameSlug).status === "missing" ||
      context.visiblePage.ruleLinks?.length
    ) {
      void discovery
        .discover(context.identity, context.visiblePage)
        .then((result) => broadcast("rules", result))
        .catch(() => undefined);
    }
    const response = {
      accepted: true,
      context,
      mod: modState
        ? {
            manifest: modState.mod.manifest,
            state: modState.state,
            unknownFields: modState.unknownFields,
            eventSummaries: modState.eventSummaries,
          }
        : undefined,
      capture: capture.status(),
    };
    broadcast("context", response);
    return response;
  });

  app.get("/api/context", async () => ({
    latest: contexts.latest(),
    contexts: contexts.list(),
  }));

  app.get("/api/context/table", async (request, reply) => {
    const parsed = GameIdentitySchema.safeParse({
      ...(request.query as object),
      platform: "bga",
    });
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    return { context: contexts.getForTable(parsed.data) ?? null };
  });

  app.get("/api/events", async () => ({
    identity: contexts.latest()?.identity,
    events: contexts.latest()?.recentEvents ?? [],
  }));

  app.get("/api/games/:slug/rules", async (request, reply) => {
    const slug = parseSlug((request.params as { slug?: string }).slug);
    if (!slug) return reply.code(400).send({ error: "Invalid game slug." });
    return {
      ...rules.status(slug),
      sources: rules.listSources(slug),
      message:
        rules.status(slug).status === "missing"
          ? "No rule source found."
          : undefined,
    };
  });

  app.get("/api/games/:slug/rules/chunks", async (request, reply) => {
    const slug = parseSlug((request.params as { slug?: string }).slug);
    if (!slug) return reply.code(400).send({ error: "Invalid game slug." });
    const parsed = z
      .object({
        sourceId: z.string().max(160).optional(),
        chunkId: z.string().max(200).optional(),
        q: z.string().max(200).optional(),
        offset: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(100).default(40),
      })
      .safeParse(request.query);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    const { sourceId, chunkId, q, offset, limit } = parsed.data;
    const query = q?.trim().toLocaleLowerCase();
    const chunks = rules
      .listChunks(slug)
      .filter(
        (chunk) =>
          (!sourceId || chunk.sourceId === sourceId) &&
          (!chunkId || chunk.id === chunkId) &&
          (!query ||
            `${chunk.title}\n${chunk.headingPath.join(" ")}\n${chunk.text}`
              .toLocaleLowerCase()
              .includes(query)),
      );
    return {
      chunks: chunks.slice(offset, offset + limit),
      total: chunks.length,
      offset,
      limit,
    };
  });

  app.post("/api/rules/discover", async (request, reply) => {
    const schema = z.object({
      identity: GameIdentitySchema,
      visiblePage: VisiblePageSnapshotSchema.optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    const result = await discovery.discover(
      parsed.data.identity,
      parsed.data.visiblePage,
      { force: true },
    );
    broadcast("rules", result);
    return result;
  });

  app.post("/api/rules/sources", async (request, reply) => {
    const schema = z.object({
      gameSlug: GameIdentitySchema.shape.gameSlug,
      title: z.string().trim().min(1).max(500),
      content: z.string().min(40).max(3_000_000),
      format: z.enum(["html", "text"]).optional(),
      language: z.string().max(20).optional(),
      url: z.string().url().max(2_000).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    const result = discovery.indexManualSource(parsed.data);
    broadcast("rules", result);
    return reply.code(201).send(result);
  });

  app.get("/api/coach/conversations/:id", async (request, reply) => {
    const parsed = z
      .string()
      .uuid()
      .safeParse((request.params as { id?: string }).id);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    const conversation = coach.getConversation(parsed.data);
    return (
      conversation ?? reply.code(404).send({ error: "Conversation not found." })
    );
  });

  app.post("/api/coach/ask", async (request, reply) => {
    const parsed = CoachAskRequestSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    const controller = new AbortController();
    const disconnected = () => {
      if (!reply.raw.writableEnded) controller.abort();
    };
    reply.raw.on("close", disconnected);
    try {
      return await coach.ask(parsed.data, controller.signal);
    } catch (error) {
      if (controller.signal.aborted)
        return reply.code(499).send({ error: "Coach request cancelled." });
      if (error instanceof ProviderNotConfiguredError) {
        return reply
          .code(409)
          .send({ error: error.message, code: "PROVIDER_NOT_CONFIGURED" });
      }
      if (error instanceof ConversationNotFoundError)
        return reply.code(404).send({ error: error.message });
      if (error instanceof ConversationScopeError)
        return reply.code(409).send({ error: error.message });
      throw error;
    } finally {
      reply.raw.off("close", disconnected);
    }
  });

  app.get("/api/settings/llm", async () => settings.getPublic());
  app.put("/api/settings/llm", async (request, reply) => {
    const schema = z.object({
      baseUrl: z.union([z.string().url(), z.literal("")]),
      model: z.string().max(200),
      apiKey: z.string().max(10_000).optional(),
      clearApiKey: z.boolean().optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    const result = settings.update(parsed.data);
    broadcast("settings", result);
    return result;
  });

  app.get("/api/capture/status", async () => capture.status());
  app.post("/api/capture/start", async (_request, reply) => {
    try {
      const result = await capture.start();
      broadcast("capture", result);
      return reply.code(201).send(result);
    } catch (error) {
      return reply.code(409).send({ error: errorMessage(error) });
    }
  });

  app.post("/api/capture/stop", async (_request, reply) => {
    try {
      const result = await capture.stop();
      broadcast("capture", result);
      return result;
    } catch (error) {
      return reply.code(409).send({ error: errorMessage(error) });
    }
  });

  app.get("/api/capture/sessions", async () => ({
    sessions: await capture.listSessions(),
  }));
  app.get("/api/capture/export", async () => {
    const status = capture.status();
    const sessionDirectories = status.sessions.map(
      (session) => session.directory,
    );
    return {
      ...(sessionDirectories.length === 1
        ? { sessionDirectory: sessionDirectories[0] }
        : {}),
      sessionDirectories,
      message: sessionDirectories.length
        ? `${sessionDirectories.length} capture session${sessionDirectories.length === 1 ? " is" : "s are"} stored locally. Review and redact them before sharing.`
        : status.active
          ? "Capture is armed and waiting for BGA table events."
          : "No capture session is available.",
    };
  });

  app.get("/api/replay", async () => replay.info());
  app.post("/api/replay/load", async (request, reply) => {
    const schema = z.object({
      gameSlug: GameIdentitySchema.shape.gameSlug,
      sessionId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send(validationError(parsed.error));
    try {
      const frame = await replay.load(
        parsed.data.gameSlug,
        parsed.data.sessionId,
      );
      broadcast("replay", replay.info());
      return { manifest: replay.info().manifest, frame };
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });
  app.post("/api/replay/step", async (_request, reply) => {
    try {
      const frame = replay.step();
      broadcast("replay", replay.info());
      return frame;
    } catch (error) {
      return reply.code(409).send({ error: errorMessage(error) });
    }
  });
  app.post("/api/replay/reset", async (_request, reply) => {
    try {
      const frame = replay.reset();
      broadcast("replay", replay.info());
      return frame;
    } catch (error) {
      return reply.code(409).send({ error: errorMessage(error) });
    }
  });

  app.get("/api/mods", async () => ({
    mods: mods.list().map((mod) => ({
      manifest: mod.manifest,
      capabilities: capabilities(mod),
    })),
  }));

  app.setErrorHandler((error, _request, reply) => {
    app.log.error(error);
    void reply
      .code(500)
      .send({ error: "Local server error.", detail: errorMessage(error) });
  });

  return {
    app,
    async close() {
      for (const socket of sockets) {
        try {
          socket.send(JSON.stringify({ type: "shutdown" }));
        } catch {
          // Socket is already closing.
        }
      }
      await app.close();
      rules.close();
      settings.close();
      conversations.close();
    },
  };
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    if (url.protocol === "https:" && isBgaHost(url.hostname)) return true;
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      isLoopback(url.hostname)
    );
  } catch {
    return false;
  }
}

function isBgaHost(hostname: string): boolean {
  const value = hostname.toLocaleLowerCase();
  return (
    value === "boardgamearena.com" || value.endsWith(".boardgamearena.com")
  );
}

function isLoopback(hostname: string): boolean {
  return (
    hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1"
  );
}

function parseSlug(value?: string): string | undefined {
  return value && /^[a-z0-9][a-z0-9-]*$/.test(value) ? value : undefined;
}

function capabilities(mod: {
  rules?: unknown;
  parser?: unknown;
  derived?: unknown;
  strategy?: unknown;
}): string[] {
  return (["rules", "parser", "derived", "strategy"] as const).filter((key) =>
    Boolean(mod[key]),
  );
}

function validationError(error: z.ZodError): {
  error: string;
  issues: z.ZodIssue[];
} {
  return { error: "Invalid request.", issues: error.issues };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
