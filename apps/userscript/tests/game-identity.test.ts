import { describe, expect, it } from "vitest";

import {
  gameSlugFromUrl,
  normalizeGameSlug,
  slugFromPath,
} from "../src/game-identity.js";

describe("BGA game identity", () => {
  it.each([
    "/player?id=84047123&section=lastresults",
    "/gamestats?player=84047123",
    "/playertables?player=84047123",
    "/gamelist",
    "/gamereview?table=123",
    "/forum/viewtopic.php?t=123",
    "/community",
    "/unknown-new-site-page",
  ])("does not mistake the site route %s for a game", (path) => {
    expect(
      gameSlugFromUrl(`https://boardgamearena.com${path}`),
    ).toBeUndefined();
  });

  it("extracts a game slug from the versioned game iframe URL", () => {
    expect(
      gameSlugFromUrl("https://boardgamearena.com/14/yro?table=908203492"),
    ).toBe("yro");
  });

  it("does not treat the tableview shell as a game", () => {
    expect(
      gameSlugFromUrl("https://boardgamearena.com/tableview?table=908203492"),
    ).toBeUndefined();
    expect(slugFromPath("/tableview")).toBeUndefined();
  });

  it("uses gamepanel query values and keeps known aliases", () => {
    expect(
      gameSlugFromUrl(
        "https://boardgamearena.com/gamepanel?game=lostruinsofarnak",
      ),
    ).toBe("arnak");
    expect(normalizeGameSlug("Lost Ruins of Arnak")).toBe("arnak");
  });

  it("waits for game identity on an archive replay page", () => {
    expect(
      gameSlugFromUrl(
        "https://boardgamearena.com/archive/replay/260812-1015/?table=900205496&player=84047123&comments=88512463;",
      ),
    ).toBeUndefined();
    expect(slugFromPath("/archive/replay/260812-1015/")).toBeUndefined();
  });
});
