import { afterEach, describe, expect, it, vi } from "vitest";

import type { RulesSource } from "@bga-ai-coach/protocol";
import { RuleStore } from "@bga-ai-coach/rag";

import { RuleDiscoveryService } from "../src/services/rule-discovery.js";

let store: RuleStore | undefined;

afterEach(() => {
  store?.close();
  store = undefined;
});

describe("rule source discovery", () => {
  it("resumes untried translations after the per-pass limit instead of dropping them", async () => {
    store = new RuleStore(":memory:");
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("gamepanel"))
        return htmlResponse(
          "<span id='game_id'>123</span><script>window.bgaConfig={requestToken:'anonymousToken123456'};</script>",
        );
      if (url.includes("gameDetails"))
        return Response.json({
          status: 1,
          results: {
            id: 123,
            links: Array.from({ length: 6 }, (_, index) => ({
              type: "rules",
              status: "valid",
              label: "Rules",
              url: `https://publisher.example.com/translation-${index}.pdf`,
            })),
          },
        });
      if (url.endsWith("translation-5.pdf"))
        return pdfResponse(
          "Setup. Each player takes two workers and resolves one action per turn. ".repeat(
            5,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const discovery = service(fetchImplementation);
    const identity = { platform: "bga" as const, gameSlug: "sample" };
    expect((await discovery.discover(identity)).status).toBe("not-found");
    expect(
      fetchImplementation.mock.calls.some(([url]) =>
        String(url).endsWith("translation-5.pdf"),
      ),
    ).toBe(false);
    const result = await discovery.discover(identity);
    expect(result.source?.url).toBe(
      "https://publisher.example.com/translation-5.pdf",
    );
    expect(
      fetchImplementation.mock.calls.filter(([url]) =>
        String(url).endsWith("translation-0.pdf"),
      ),
    ).toHaveLength(1);
  });

  it("keeps anonymous BGA credentials out of external document requests and stored rules", async () => {
    store = new RuleStore(":memory:");
    const token = "anonymousToken123456";
    const visitor = "visitor=anonymousCatalogSession";
    const fetchImplementation = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      if (
        url.hostname === "boardgamearena.com" &&
        url.pathname === "/gamepanel"
      ) {
        expect(headers.get("cookie")).toBeNull();
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://en.boardgamearena.com/gamepanel?game=sample",
            "set-cookie": `${visitor}; Domain=.boardgamearena.com; Secure; HttpOnly`,
          },
        });
      }
      if (url.pathname === "/gamepanel") {
        expect(headers.get("cookie")).toBe(visitor);
        return htmlResponse(
          `<span id="game_id">123</span><script>window.bgaConfig={requestToken:'${token}'};</script>`,
        );
      }
      if (url.pathname.endsWith("gameDetails.html")) {
        expect(url.origin).toBe("https://en.boardgamearena.com");
        expect(headers.get("cookie")).toBe(visitor);
        expect(headers.get("x-request-token")).toBe(token);
        expect(init?.redirect).toBe("error");
        return Response.json({
          status: 1,
          results: {
            id: 123,
            links: [
              {
                type: "rules",
                status: "valid",
                label: "Rules",
                url: "https://publisher.example.com/rules.pdf",
              },
            ],
          },
        });
      }
      expect(headers.get("cookie")).toBeNull();
      expect(headers.get("x-request-token")).toBeNull();
      if (url.hostname === "publisher.example.com")
        return pdfResponse(
          "Setup. Each player takes two workers and resolves one action per turn. ".repeat(
            5,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const result = await service(fetchImplementation).discover({
      platform: "bga",
      gameSlug: "sample",
    });
    expect(result.source?.url).toBe("https://publisher.example.com/rules.pdf");
    const indexed = JSON.stringify({
      result,
      sources: store.listSources("sample"),
      chunks: store.listChunks("sample"),
    });
    expect(indexed).not.toContain(token);
    expect(indexed).not.toContain(visitor);
  });

  it("tries the next translated rulebook when a PDF redirects to a product page", async () => {
    store = new RuleStore(":memory:");
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("gamepanel"))
        return htmlResponse(
          `<span id="game_id">123</span><script>window.bgaConfig={requestToken:'anonymousToken123456'};</script>`,
        );
      if (url.includes("gameDetails"))
        return Response.json({
          status: 1,
          results: {
            id: 123,
            links: [
              {
                type: "rules",
                status: "valid",
                label: "Rules",
                url: "https://publisher.example.com/old.pdf",
                lang: "en",
              },
              {
                type: "rules",
                status: "valid",
                label: "Rules",
                url: "https://publisher.example.com/fr.pdf",
                lang: "fr",
              },
            ],
          },
        });
      if (url.endsWith("old.pdf"))
        return htmlResponse(
          `<h1>Product</h1><p>${"Players use cards to gain points in this game. ".repeat(20)}</p>`,
        );
      if (url.endsWith("fr.pdf"))
        return pdfResponse(
          "Setup. Each player takes two workers and resolves one action per turn. ".repeat(
            5,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const result = await service(fetchImplementation).discover({
      platform: "bga",
      gameSlug: "sample",
    });
    expect(store.listSources("sample").map((source) => source.url)).toEqual([
      "https://publisher.example.com/fr.pdf",
    ]);
    expect(
      result.attempts?.find((attempt) => attempt.url.endsWith("old.pdf"))
        ?.status,
    ).toBe("no-text");
  });

  it("requests HTML first and follows a mislabeled publisher page", async () => {
    store = new RuleStore(":memory:");
    const fetchImplementation = vi.fn<typeof fetch>(async (input, init) => {
      expect(new Headers(init?.headers).get("accept")).toMatch(/^text\/html,/);
      const url = String(input);
      if (url.includes("gamepanel"))
        return htmlResponse(
          '<div id="thankyou"><a href="http://publisher.example.com/">Publisher</a></div>',
        );
      if (url === "https://publisher.example.com/")
        return new Response(
          '<!doctype html><html><body><a href="/products/sample-deluxe">Sample</a></body></html>',
          { headers: { "content-type": "application/pdf; charset=utf-8" } },
        );
      if (url.endsWith("/products/sample-deluxe"))
        return htmlResponse('<a href="/sample.pdf">Rulebook</a>');
      if (url.endsWith("/sample.pdf"))
        return pdfResponse(
          "Setup. Players take turns placing a worker and gain victory points. ".repeat(
            5,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const result = await service(fetchImplementation).discover({
      platform: "bga",
      gameSlug: "sample",
    });
    expect(result.source?.url).toBe("https://publisher.example.com/sample.pdf");
    expect(
      fetchImplementation.mock.calls.every(([url]) =>
        String(url).startsWith("https:"),
      ),
    ).toBe(true);
  });

  it("follows a rulebook link from BGA HTML and indexes the PDF", async () => {
    store = new RuleStore(":memory:");
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("gamepanel")) {
        return htmlResponse(`<main>
          <h1>Gameplay</h1>
          <p>${"Players recruit one card during the action phase. ".repeat(20)}</p>
          <a href="https://rules.example.com/yro.pdf">Complete rulebook PDF</a>
        </main>`);
      }
      if (url === "https://rules.example.com/yro.pdf") {
        return pdfResponse(
          "Combat phase. The three vertical columns each contribute the Power of their frontline Adventurer card. ".repeat(
            3,
          ),
        );
      }
      return new Response("Not found", { status: 404 });
    });
    const discovery = service(fetchImplementation);

    const result = await discovery.discover({
      platform: "bga",
      gameSlug: "yro",
    });

    expect(result.status).toBe("indexed");
    expect(result.source?.type).toBe("official-pdf");
    expect(store.status("yro").sourceCount).toBe(2);
    expect(
      store
        .listChunks("yro")
        .map((chunk) => chunk.text)
        .join("\n"),
    ).toContain("three vertical columns");
  });

  it("upgrades an existing summary when a new complete PDF becomes visible", async () => {
    store = new RuleStore(":memory:");
    let pdfAvailable = false;
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("gamepanel")) {
        return htmlResponse(`<main>
          <h1>Gameplay</h1>
          <p>${"Players take turns and resolve one visible action. ".repeat(20)}</p>
        </main>`);
      }
      if (pdfAvailable && url === "https://rules.example.com/full.pdf")
        return pdfResponse(
          "Combat phase. Only the frontline card in each vertical column contributes Power. ".repeat(
            3,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const discovery = service(fetchImplementation);

    await discovery.discover({ platform: "bga", gameSlug: "sample" });
    expect(store.status("sample").sourceCount).toBe(1);

    pdfAvailable = true;
    const upgraded = await discovery.discover(
      { platform: "bga", gameSlug: "sample" },
      {
        ruleLinks: [
          {
            title: "Complete Rulebook",
            url: "https://rules.example.com/full.pdf",
          },
        ],
      },
    );

    expect(upgraded.status).toBe("indexed");
    expect(store.status("sample").sourceCount).toBe(2);
    expect(
      store
        .listChunks("sample")
        .some((chunk) => chunk.text.includes("frontline card")),
    ).toBe(true);
  });

  it("accepts a PDF download above the HTML limit with a generic binary content type", async () => {
    store = new RuleStore(":memory:");
    const pdf = makeMinimalPdf(
      "Setup and clan abilities. Each player receives their clan board and follows its worker placement rules. ".repeat(
        3,
      ),
    );
    const bytes = new Uint8Array(3_100_000).fill(32);
    bytes.set(pdf);
    const fetchImplementation = vi.fn<typeof fetch>(async (input) =>
      String(input).includes("drive.google.com/uc?")
        ? new Response(bytes.buffer, {
            headers: {
              "content-type": "application/octet-stream",
              "content-length": String(bytes.length),
            },
          })
        : new Response("Not found", { status: 404 }),
    );
    const result = await service(fetchImplementation).discover(
      { platform: "bga", gameSlug: "sample" },
      {
        ruleLinks: [
          {
            title: "Complete rulebook",
            url: "https://drive.google.com/open?id=publicPdf123",
          },
        ],
      },
    );
    expect(result.source?.type).toBe("official-pdf");
    expect(store.listChunks("sample")[0]?.text).toContain("clan abilities");
  });

  it("consumes declared Mod sources and rejects private external addresses", async () => {
    store = new RuleStore(":memory:");
    const modSource: RulesSource = {
      id: "sample-official-pdf",
      gameSlug: "sample",
      type: "official-pdf",
      url: "https://rules.example.com/mod.pdf",
      title: "Sample Official Rulebook",
    };
    const requested: string[] = [];
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === modSource.url)
        return pdfResponse(
          "Setup phase. Each player receives a board and five cards. ".repeat(
            4,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const discovery = new RuleDiscoveryService(store, {
      fetchImplementation,
      resolveHostname: async () => ["93.184.216.34"],
      sourcesForGame: () => [modSource],
    });

    await discovery.discover(
      { platform: "bga", gameSlug: "sample" },
      {
        ruleLinks: [
          {
            title: "Private rules",
            url: "https://127.0.0.1/rules.pdf",
          },
          {
            title: "IPv4-mapped private rules",
            url: "https://[::ffff:7f00:1]/rules.pdf",
          },
        ],
      },
    );

    expect(store.listSources("sample")[0]?.id).toBe(modSource.id);
    expect(requested).not.toContain("https://127.0.0.1/rules.pdf");
    expect(requested).not.toContain("https://[::ffff:7f00:1]/rules.pdf");
  });

  it("allows public addresses adjacent to documentation ranges", async () => {
    store = new RuleStore(":memory:");
    const requested: string[] = [];
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === "https://rules.example.com/public.pdf")
        return pdfResponse(
          "Gameplay phase. Each player resolves the action shown on their board. ".repeat(
            4,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const discovery = new RuleDiscoveryService(store, {
      fetchImplementation,
      resolveHostname: async () => ["198.51.1.7"],
    });

    const result = await discovery.discover(
      { platform: "bga", gameSlug: "sample" },
      {
        ruleLinks: [
          {
            title: "Public rulebook",
            url: "https://rules.example.com/public.pdf",
          },
        ],
      },
    );

    expect(result.status).toBe("indexed");
    expect(requested).toContain("https://rules.example.com/public.pdf");
  });

  it("revalidates redirect targets before fetching them", async () => {
    store = new RuleStore(":memory:");
    const fetchImplementation = vi.fn<typeof fetch>(async (input) =>
      String(input) === "https://rules.example.com/redirect.pdf"
        ? new Response(null, {
            status: 302,
            headers: { location: "https://127.0.0.1/private.pdf" },
          })
        : new Response("Not found", { status: 404 }),
    );
    await service(fetchImplementation).discover(
      { platform: "bga", gameSlug: "sample" },
      {
        ruleLinks: [
          { title: "Rules", url: "https://rules.example.com/redirect.pdf" },
        ],
      },
    );
    expect(
      fetchImplementation.mock.calls.map(([url]) => String(url)),
    ).not.toContain("https://127.0.0.1/private.pdf");
    expect(store.status("sample").chunkCount).toBe(0);
  });

  it("still discovers supplemental sources when a PDF has been indexed", async () => {
    store = new RuleStore(":memory:");
    const source: RulesSource = {
      id: "sample-complete-pdf",
      gameSlug: "sample",
      type: "official-pdf",
      title: "Sample Complete Rulebook",
    };
    store.indexSource(source, [
      {
        id: "sample-complete-pdf:page-1",
        gameSlug: "sample",
        sourceId: source.id,
        title: "Page 1",
        headingPath: ["Sample Complete Rulebook", "Page 1"],
        text: "Complete setup and gameplay rules are already available.",
      },
    ]);
    const fetchImplementation = vi.fn<typeof fetch>(async (input) =>
      String(input) === "https://rules.example.com/appendix.pdf"
        ? pdfResponse(
            "Clan abilities. The second clan begins with three workers and pays for their placement. ".repeat(
              3,
            ),
          )
        : new Response("Not found", { status: 404 }),
    );
    const discovery = service(fetchImplementation);

    const identity = {
      platform: "bga" as const,
      gameSlug: "sample",
    };
    const result = await discovery.discover(identity, {
      ruleLinks: [
        {
          title: "Clan appendix",
          url: "https://rules.example.com/appendix.pdf",
        },
      ],
    });

    expect(result.status).toBe("indexed");
    expect(
      store
        .listChunks("sample")
        .some((chunk) => chunk.text.includes("three workers")),
    ).toBe(true);
    fetchImplementation.mockClear();
    await discovery.discover(identity, {
      ruleLinks: [
        {
          title: "Clan appendix",
          url: "https://rules.example.com/appendix.pdf",
        },
      ],
    });
    expect(fetchImplementation).not.toHaveBeenCalled();
  });

  it("discovers a new game's rulebook through its publisher without visible rule links", async () => {
    store = new RuleStore(":memory:");
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("gamepanel"))
        return htmlResponse(
          `<div id="thankyou">Thanks to <a href="https://publisher.example.com/">Publisher</a></div>`,
        );
      if (url === "https://publisher.example.com/")
        return htmlResponse(
          `<nav><a href="/new-game/">New Game</a><a href="/unrelated-game/">Unrelated Game</a></nav>`,
        );
      if (url === "https://publisher.example.com/new-game/")
        return htmlResponse(
          `<main><a href="/new-game/rules/">Rules</a></main>`,
        );
      if (url === "https://publisher.example.com/new-game/rules/")
        return htmlResponse(
          `<main><h2>Rules</h2><a href="https://drive.google.com/open?id=publicRulebook123">English</a></main>`,
        );
      if (
        url ===
        "https://drive.google.com/uc?export=download&id=publicRulebook123"
      )
        return pdfResponse(
          "Clan MacDonald can use workers as fishermen. Clan Fergusson begins with three workers and extra shipping. ".repeat(
            3,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const result = await service(fetchImplementation).discover({
      platform: "bga",
      gameSlug: "newgame",
    });
    expect(result.status).toBe("indexed");
    expect(
      store
        .listChunks("newgame")
        .map((chunk) => chunk.text)
        .join(" "),
    ).toContain("Clan Fergusson");
    expect(
      fetchImplementation.mock.calls.map(([url]) => String(url)),
    ).not.toContain("https://publisher.example.com/unrelated-game/");
  });

  it("rejects old clients' mislabeled BGA navigation instead of indexing it as rules", async () => {
    store = new RuleStore(":memory:");
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      htmlResponse(
        `<main><p>${"Play with players worldwide. No download needed. ".repeat(25)}</p></main>`,
      ),
    );
    const result = await service(fetchImplementation).discover(
      { platform: "bga", gameSlug: "sample" },
      {
        ruleLinks: [
          { title: "Rules", url: "https://boardgamearena.com/" },
          { title: "Rules", url: "https://boardgamearena.com/table?table=42" },
          {
            title: "Rules",
            url: "https://boardgamearena.com/archive/replay/version/?table=42",
          },
        ],
      },
    );
    expect(result.status).toBe("not-found");
    expect(store.status("sample").chunkCount).toBe(0);
    expect(
      fetchImplementation.mock.calls.map(([url]) => String(url)),
    ).not.toContain("https://boardgamearena.com/table?table=42");
  });

  it("removes legacy navigation cache entries while preserving manual rules", async () => {
    store = new RuleStore(":memory:");
    for (const id of ["auto:legacy", "manual:rules"]) {
      store.indexSource(
        {
          id,
          gameSlug: "sample",
          type: id.startsWith("auto:") ? "bga-gamehelp" : "manual",
          url: "https://boardgamearena.com/",
        },
        [
          {
            id: `${id}:chunk`,
            gameSlug: "sample",
            sourceId: id,
            title: "Rules",
            headingPath: [],
            text: "User-supplied rules remain available.",
          },
        ],
      );
    }
    await service(
      async () => new Response("Not found", { status: 404 }),
    ).discover({ platform: "bga", gameSlug: "sample" });
    expect(store.listSources("sample").map((source) => source.id)).toEqual([
      "manual:rules",
    ]);
    expect(store.listChunks("sample").map((chunk) => chunk.sourceId)).toEqual([
      "manual:rules",
    ]);
  });

  it("resumes unvisited rule links after the discovery time budget", async () => {
    store = new RuleStore(":memory:");
    let now = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("gamepanel")) {
        now = 46_000;
        return htmlResponse(
          `<main><a href="https://rules.example.com/deferred.pdf">Rulebook</a></main>`,
        );
      }
      if (url.endsWith("deferred.pdf"))
        return pdfResponse(
          "Setup phase. Each player chooses a clan and receives its full starting resources. ".repeat(
            3,
          ),
        );
      return new Response("Not found", { status: 404 });
    });
    const discovery = service(fetchImplementation);
    const identity = { platform: "bga" as const, gameSlug: "sample" };
    expect((await discovery.discover(identity)).status).toBe("not-found");
    expect((await discovery.discover(identity)).status).toBe("indexed");
    expect(store.listChunks("sample")[0]?.text).toContain("starting resources");
  });
});

function service(fetchImplementation: typeof fetch): RuleDiscoveryService {
  return new RuleDiscoveryService(store!, {
    fetchImplementation,
    resolveHostname: async () => ["93.184.216.34"],
  });
}

function htmlResponse(html: string): Response {
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function pdfResponse(text: string): Response {
  const body = new Uint8Array(makeMinimalPdf(text)).buffer;
  return new Response(body, {
    headers: { "content-type": "application/pdf" },
  });
}

function makeMinimalPdf(text: string): Uint8Array {
  const escaped = text.replace(/([\\()])/g, "\\$1");
  const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
