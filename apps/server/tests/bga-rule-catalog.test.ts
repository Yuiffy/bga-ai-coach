import { describe, expect, it, vi } from "vitest";
import {
  fetchBgaRuleCatalog,
  parseBgaRuleCatalog,
} from "../src/services/bga-rule-catalog.js";

describe("BGA public rule catalogue", () => {
  const rules = {
    type: "rules",
    status: "valid",
    url: "https://publisher.example.com/rules.pdf",
    label: "Complete Rules",
    lang: "en",
  };
  it("selects valid rule documents from the matching game", () => {
    const data = {
      status: 1,
      results: {
        id: 123,
        game_name: "Sample Game",
        links: [
          rules,
          { ...rules, type: "video" },
          { ...rules, status: "pending" },
          { ...rules, url: "https://boardgamearena.com/player?id=1" },
        ],
      },
    };
    expect(parseBgaRuleCatalog(data, "123")).toEqual([
      {
        title: "Complete Rules",
        url: rules.url,
        language: "en",
        variantGroup: "bga:123:rulebook",
      },
    ]);
    expect(parseBgaRuleCatalog(data, "456")).toEqual([]);
    expect(() => parseBgaRuleCatalog({ status: 0 }, "123")).toThrow(
      "unavailable",
    );
  });
  it("uses only its anonymous bootstrap token and refuses redirects", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json({
        status: 1,
        results: { id: 123, game_name: "Sample Game", links: [rules] },
      }),
    );
    const result = await fetchBgaRuleCatalog({
      html: "<span id='game_id'>123</span><script>window.bgaConfig={requestToken:'anonymousToken123456'};</script>",
      pageUrl: new URL("https://en.boardgamearena.com/gamepanel?game=sample"),
      cookie: "visitor=anonymous",
      fetchImplementation,
      signal: new AbortController().signal,
    });
    const [url, init] = fetchImplementation.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://en.boardgamearena.com/gamelist/gamelist/gameDetails.html?game=sample",
    );
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("cookie")).toBe("visitor=anonymous");
    expect(result).toHaveLength(1);
  });
});
