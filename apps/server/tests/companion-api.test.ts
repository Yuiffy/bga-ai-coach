import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCoachServer, type CoachServer } from "../src/app.js";
import { RuleDiscoveryService } from "../src/services/rule-discovery.js";

let server: CoachServer;
beforeEach(async () => {
  vi.spyOn(RuleDiscoveryService.prototype, "discover").mockResolvedValue({
    gameSlug: "fixture",
    status: "cached",
    chunkCount: 0,
  });
  server = await createCoachServer({
    projectRoot: process.cwd(),
    host: "127.0.0.1",
    port: 0,
    databasePath: ":memory:",
    dataDirectory: "tmp",
    sessionsDirectory: "tmp",
  });
});
afterEach(async () => {
  await server.close();
});

describe("companion API", () => {
  it("reads only the requested table, including visible logs and iframe player context", async () => {
    for (const tableId of ["42", "99"])
      await server.app.inject({
        method: "POST",
        url: "/api/events",
        payload: {
          identity: {
            platform: "bga",
            gameSlug: "fixture",
            tableId,
            playerId: "7",
          },
          timestamp: Number(tableId),
          source: "dom",
          visibleAfter: {
            text: `Table ${tableId}`,
            logs: [{ id: "log", text: `Player action at ${tableId}` }],
          },
        },
      });
    const response = await server.app.inject(
      "/api/context/table?gameSlug=fixture&tableId=42",
    );
    expect(response.json().context.identity.tableId).toBe("42");
    expect(response.json().context.visiblePage.logs[0].text).toContain("42");
    expect(
      (
        await server.app.inject(
          "/api/context/table?gameSlug=fixture&tableId=42&playerId=8",
        )
      ).json().context,
    ).toBeNull();
    expect(
      (
        await server.app.inject(
          "/api/context/table?gameSlug=fixture&tableId=unknown",
        )
      ).json().context,
    ).toBeNull();
  });

  it("exposes searchable, paginated rule text and exact citation lookup per game", async () => {
    for (const gameSlug of ["fixture", "another"])
      await server.app.inject({
        method: "POST",
        url: "/api/rules/sources",
        payload: {
          gameSlug,
          title: "Rules",
          format: "html",
          url: "https://example.com/rules",
          language: "en",
          content:
            "<main><h1>Recruit</h1><p>Spend two coins to recruit an adventurer from the visible row.</p><h1>Scoring</h1><p>Score each completed objective at the end of this demonstration.</p></main>",
        },
      });
    const response = (
      await server.app.inject("/api/games/fixture/rules/chunks?q=coins&limit=1")
    ).json();
    expect(response.total).toBe(1);
    expect(response.chunks[0].text).toContain("two coins");
    const chunk = response.chunks[0];
    expect(
      (
        await server.app.inject(
          `/api/games/fixture/rules/chunks?chunkId=${encodeURIComponent(chunk.id)}`,
        )
      ).json().chunks,
    ).toHaveLength(1);
    expect(
      (
        await server.app.inject(
          `/api/games/another/rules/chunks?chunkId=${encodeURIComponent(chunk.id)}`,
        )
      ).json().total,
    ).toBe(0);
    expect(
      (await server.app.inject("/api/games/fixture/rules/chunks?limit=10000"))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await server.app.inject(
          "/api/games/fixture/rules/chunks?offset=1&limit=1",
        )
      ).json().chunks,
    ).toHaveLength(1);
  });
});
