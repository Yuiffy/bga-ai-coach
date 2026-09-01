import { describe, expect, it } from "vitest";

import type { RulesSource } from "@bga-ai-coach/protocol";

import { parseRulesPdf } from "../src/index.js";

const source: RulesSource = {
  id: "pdf-rules",
  gameSlug: "sample",
  type: "official-pdf",
  title: "Sample Rulebook",
  url: "https://rules.example.com/sample.pdf",
};

describe("PDF rule parser", () => {
  it("extracts page-scoped rule chunks from a PDF", async () => {
    const pdf = makeMinimalPdf(
      "Combat phase. Add the Power of each frontline card in all three columns. ".repeat(
        3,
      ),
    );

    const chunks = await parseRulesPdf(source, pdf, { minCharacters: 20 });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.headingPath).toEqual(["Sample Rulebook", "Page 1"]);
    expect(chunks[0]?.text).toContain("all three columns");
    expect(chunks[0]?.sourceUrl).toBe(source.url);
  });
});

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
