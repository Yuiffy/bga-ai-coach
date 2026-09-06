import { lookup } from "node:dns/promises";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { request, type RequestOptions } from "node:https";
import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchPinnedRuleSource,
  resolvePublicRuleAddresses,
} from "../src/services/rule-network.js";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("node:https", () => ({ request: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

describe("rule source networking", () => {
  it("resolves synthetic proxy addresses over HTTPS while leaving private addresses for rejection", async () => {
    vi.mocked(lookup).mockResolvedValue([
      { address: "198.18.0.129", family: 4 },
    ] as never);
    const dnsFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            Status: 0,
            Answer: [
              { type: 5, data: "publisher.example.com" },
              { type: 1, data: "93.184.216.34" },
            ],
          }),
        ),
    );
    vi.stubGlobal("fetch", dnsFetch);
    expect(await resolvePublicRuleAddresses("publisher.example.com")).toEqual([
      "93.184.216.34",
    ]);
    expect(String(dnsFetch.mock.calls[0]?.[0])).toBe(
      "https://cloudflare-dns.com/dns-query?name=publisher.example.com&type=A",
    );

    dnsFetch.mockClear();
    vi.mocked(lookup).mockResolvedValue([
      { address: "127.0.0.1", family: 4 },
    ] as never);
    expect(await resolvePublicRuleAddresses("private.example.com")).toEqual([
      "127.0.0.1",
    ]);
    expect(dnsFetch).not.toHaveBeenCalled();
  });

  it("fails closed when public DNS cannot resolve the proxy hostname", async () => {
    vi.mocked(lookup).mockResolvedValue([
      { address: "198.19.0.5", family: 4 },
    ] as never);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ Status: 3 }))),
    );
    expect(await resolvePublicRuleAddresses("missing.example.com")).toEqual([]);
  });

  it("pins the verified IP while retaining the original HTTPS hostname", async () => {
    let capturedOptions: RequestOptions | undefined;
    const source = new URL("https://publisher.example.com/rules.pdf");
    vi.mocked(request).mockImplementation(((
      url: URL,
      options: RequestOptions,
      callback: (response: IncomingMessage) => void,
    ) => {
      expect(url).toBe(source);
      capturedOptions = options;
      const req = new EventEmitter() as ClientRequest;
      req.end = vi.fn(() => {
        const response = Object.assign(new PassThrough(), {
          statusCode: 200,
          headers: { "content-type": "text/plain" },
        });
        callback(response as unknown as IncomingMessage);
        response.end("Public rule text");
        return req;
      });
      return req;
    }) as typeof request);

    const response = await fetchPinnedRuleSource(source, {}, ["93.184.216.34"]);
    const resolved = vi.fn();
    capturedOptions!.lookup!("publisher.example.com", { all: true }, resolved);
    expect(resolved).toHaveBeenCalledWith(null, [
      { address: "93.184.216.34", family: 4 },
    ]);
    expect(await response.text()).toBe("Public rule text");
    expect(lookup).not.toHaveBeenCalled();
  });
});
