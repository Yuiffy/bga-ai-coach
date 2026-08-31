import { describe, expect, it } from "vitest";

import {
  gameSlugFromUrl,
  normalizeGameSlug,
  slugFromPath,
} from "../src/game-identity.js";

describe("BGA game identity", () => {
  it("extracts a game slug from the versioned game iframe URL", () => {
    expect(
      gameSlugFromUrl(
        "https://boardgamearena.com/14/yro?table=908203492",
      ),
    ).toBe("yro");
  });

  it("does not treat the tableview shell as a game", () => {
    expect(
      gameSlugFromUrl(
        "https://boardgamearena.com/tableview?table=908203492",
      ),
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
});
