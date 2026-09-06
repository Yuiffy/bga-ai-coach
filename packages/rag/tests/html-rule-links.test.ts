import { describe, expect, it } from "vitest";

import { extractRuleLinksFromHtml, normalizeRuleUrl } from "../src/index.js";

describe("HTML rule link discovery", () => {
  it("does not follow related posts for other games from a rule article", () => {
    const links = extractRuleLinksFromHtml(
      `<article><a href="/bga_yro/faq">FAQ</a><a href="/rules.pdf">Rules</a></article>
       <div><a href="/bga_othergame/">Other game rules</a></div>`,
      "https://blog.example.com/bga_yro/",
      40,
      { gameSlug: "yro" },
    );
    expect(links.map((link) => link.url)).toEqual([
      "https://blog.example.com/bga_yro/faq",
      "https://blog.example.com/rules.pdf",
    ]);
    expect(
      normalizeRuleUrl("https://index.php/?title=Gamehelpsample"),
    ).toBeUndefined();
  });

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

  it("upgrades legacy HTTP links and rejects non-web sources", () => {
    expect(normalizeRuleUrl("http://example.com/rules.pdf")).toBe(
      "https://example.com/rules.pdf",
    );
    expect(normalizeRuleUrl("javascript://")).toBeUndefined();
  });

  it.each([
    ["parks", "/products/parks-2nd-edition"],
    ["luthier", "/products/luthier-deluxe"],
    ["arnak", "/games/lost-ruins-of-arnak/"],
    ["greatwesterntrail", "/games/great-western-trail-second-edition/"],
  ])("finds the publisher product page for %s", (gameSlug, path) => {
    const links = extractRuleLinksFromHtml(
      `<footer><a href="${path}">Game</a>
       <a href="/games/other-game">Other Game</a>
       <a href="/games/lost-ruins-of-arnak-surprise-shipment">Expansion</a></footer>`,
      "https://publisher.example.com/",
      40,
      { gameSlug, publisherIndex: true },
    );
    expect(links).toEqual([
      {
        title: "Game",
        url: `https://publisher.example.com${path}`,
        kind: "game",
      },
    ]);
  });

  it("finds an unlabeled BGA Gamehelp link and rejects navigation anchors", () => {
    expect(
      extractRuleLinksFromHtml(
        `<a href="https://en.doc.boardgamearena.com/Gamehelpsample"></a>
       <a href="#rules">Rules</a>
       <a href="/">Rules</a>
       <a href="/table?table=42">Rules</a>`,
        "https://boardgamearena.com/gamepanel?game=sample",
      ),
    ).toEqual([
      {
        title: "Rules",
        url: "https://en.doc.boardgamearena.com/Gamehelpsample",
      },
    ]);
  });

  it("recognizes language-only document links with their section context", () => {
    const links = extractRuleLinksFromHtml(
      `<main><h2>Rules</h2>
       <p><a href="https://drive.google.com/open?id=rulebook123">English</a></p>
       <h2>Player Aid</h2>
       <p><a href="https://drive.google.com/file/d/aid123/view">English</a></p>
       <a href="https://publisher.example.com/game/faq/">FAQ</a>
       <a href="#errata">Errata</a></main>`,
      "https://publisher.example.com/game/rules/",
    );
    expect(links.map((link) => link.title)).toEqual([
      "Rules - English",
      "Player Aid - English",
      "FAQ",
    ]);
    expect(links[0]).toMatchObject({ language: "en" });
    expect(links[1]).toMatchObject({ language: "en" });
  });
});
