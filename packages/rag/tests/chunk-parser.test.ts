import { describe, expect, it } from "vitest";

import type { RulesSource } from "@bga-ai-coach/protocol";

import { parseRulesHtml, parseRulesText } from "../src/index.js";

const source: RulesSource = {
  id: "test-rules",
  gameSlug: "test-game",
  type: "manual",
  title: "Test Game Rules",
};

describe("rule chunk parser", () => {
  it("removes navigation and keeps heading paths with semantic paragraphs", () => {
    const chunks = parseRulesHtml(
      source,
      `<!doctype html>
       <html><head><title>Ignored shell title</title></head><body>
         <nav>Account settings and unrelated navigation</nav>
         <main>
           <h1>How to play</h1>
           <p>Players take turns placing one worker on an available site.</p>
           <h2>Drawing cards</h2>
           <p>Draw up to five cards at the end of setup, then keep them hidden.</p>
         </main>
       </body></html>`,
      { minCharacters: 10 },
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.headingPath).toEqual(["How to play"]);
    expect(chunks[1]?.headingPath).toEqual(["How to play", "Drawing cards"]);
    expect(chunks.map((chunk) => chunk.text).join(" ")).not.toContain(
      "Account settings",
    );
  });

  it("parses markdown headings without requiring HTML", () => {
    const chunks = parseRulesText(
      source,
      "# Setup\n\nEach player receives two workers and one coin.\n\n## First round\n\nChoose a starting player.",
      { minCharacters: 10 },
    );
    expect(chunks.map((chunk) => chunk.title)).toEqual([
      "Setup",
      "First round",
    ]);
  });

  it("preserves deep ability headings and short rule text when document validation is separate", () => {
    const chunks = parseRulesHtml(
      source,
      `<main><h1>Rules</h1><h2>Clans</h2><h3>Abilities</h3>
      <h4>First clan</h4><p>Start with three workers.</p>
      <h4>Second clan</h4><p>Workers may fish.</p></main>`,
      { minCharacters: 1 },
    );
    expect(chunks.map((chunk) => chunk.title)).toEqual([
      "First clan",
      "Second clan",
    ]);
    expect(chunks[1]?.headingPath).toEqual([
      "Rules",
      "Clans",
      "Abilities",
      "Second clan",
    ]);
    expect(chunks[1]?.text).toBe("Workers may fish.");
  });
});
