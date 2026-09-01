import { describe, expect, it } from "vitest";

import { extractRuleLinksFromHtml, normalizeRuleUrl } from "../src/index.js";

describe("HTML rule link discovery", () => {
  it("unwraps BGA outbound links and keeps direct PDFs", () => {
    const links = extractRuleLinksFromHtml(
      `<main>
        <a href="/link?url=https%3A%2F%2Fboardgamegeek.com%2Ffilepage%2F283886%2Fyro-rulebook&id=35137">Rulebook from BGG</a>
        <a href="https://publisher.example.com/yro.pdf">Official PDF</a>
        <a href="https://en.doc.boardgamearena.com/Wiki_formatting">BGA wiki</a>
        <a href="https://en.doc.boardgamearena.com/Special:RecentChanges">Recent rules changes</a>
        <a href="/player?id=4">Player profile</a>
      </main>`,
      "https://boardgamearena.com/gamepanel?game=yro",
    );

    expect(links).toEqual([
      {
        title: "Rulebook from BGG",
        url: "https://boardgamegeek.com/filepage/283886/yro-rulebook",
      },
      {
        title: "Official PDF",
        url: "https://publisher.example.com/yro.pdf",
      },
    ]);
  });

  it("rejects non-HTTPS rule sources", () => {
    expect(normalizeRuleUrl("http://example.com/rules.pdf")).toBeUndefined();
    expect(normalizeRuleUrl("javascript://")).toBeUndefined();
  });
});
