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

  it("uses the cache once a complete PDF has been indexed", async () => {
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
    const fetchImplementation = vi.fn<typeof fetch>();
    const discovery = service(fetchImplementation);

    const result = await discovery.discover({
      platform: "bga",
      gameSlug: "sample",
    });

    expect(result.status).toBe("cached");
    expect(result.source?.id).toBe(source.id);
    expect(fetchImplementation).not.toHaveBeenCalled();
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
