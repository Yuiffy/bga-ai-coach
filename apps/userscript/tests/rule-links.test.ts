import { describe, expect, it } from "vitest";

import {
  isLikelyRuleLink,
  normalizeVisibleRuleUrl,
} from "../src/rule-links.js";

describe("visible rule links", () => {
  it("unwraps BGA outbound links to the real rule source", () => {
    expect(
      normalizeVisibleRuleUrl(
        "https://boardgamearena.com/link?url=https%3A%2F%2Fboardgamegeek.com%2Ffilepage%2F283886%2Fyro-rulebook&id=35137",
      ),
    ).toBe("https://boardgamegeek.com/filepage/283886/yro-rulebook");
  });

  it("recognizes PDFs and multilingual rulebook labels", () => {
    expect(
      isLikelyRuleLink(
        "Rulebook from BGG",
        "https://boardgamegeek.com/filepage/283886/yro-rulebook",
      ),
    ).toBe(true);
    expect(
      isLikelyRuleLink(
        "YRO の遊び方・魅力をご紹介！",
        "https://example.com/yro",
      ),
    ).toBe(true);
    expect(isLikelyRuleLink("Document", "https://example.com/game.pdf")).toBe(
      true,
    );
  });

  it("rejects non-HTTPS and unrelated links", () => {
    expect(normalizeVisibleRuleUrl("javascript://")).toBeUndefined();
    expect(isLikelyRuleLink("Profile", "https://example.com/player/42")).toBe(
      false,
    );
    expect(
      isLikelyRuleLink(
        "Recent rules changes",
        "https://en.doc.boardgamearena.com/Special:RecentChanges",
      ),
    ).toBe(false);
    expect(isLikelyRuleLink("", "https://boardgamearena.com/")).toBe(false);
    expect(
      isLikelyRuleLink("Rules", "https://boardgamearena.com/table?table=42"),
    ).toBe(false);
    expect(
      normalizeVisibleRuleUrl(
        "https://boardgamearena.com/archive/replay/version/?table=42#rules",
      ),
    ).toBeUndefined();
    expect(
      isLikelyRuleLink("", "https://en.doc.boardgamearena.com/Gamehelpsample"),
    ).toBe(true);
  });
});
