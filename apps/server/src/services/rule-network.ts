import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

export async function resolvePublicRuleAddresses(
  hostname: string,
): Promise<string[]> {
  const addresses = (await lookup(hostname, { all: true, verbatim: true })).map(
    (entry) => entry.address,
  );
  // DNS proxies can return synthetic 198.18/15 addresses. Resolve independently,
  // then let the caller validate and pin the real addresses; never allow the fake range.
  if (
    addresses.length &&
    addresses.every((address) => /^198\.(18|19)\./.test(address))
  ) {
    const url = new URL("https://cloudflare-dns.com/dns-query");
    url.searchParams.set("name", hostname);
    url.searchParams.set("type", "A");
    const response = await fetch(url, {
      headers: { accept: "application/dns-json" },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error("Public rule source DNS lookup failed.");
    const data = (await response.json()) as {
      Status?: number;
      Answer?: Array<{ type?: number; data?: string }>;
    };
    if (data.Status !== 0 || !Array.isArray(data.Answer)) return [];
    return data.Answer.flatMap((answer) =>
      answer.type === 1 &&
      typeof answer.data === "string" &&
      isIP(answer.data) === 4
        ? [answer.data]
        : [],
    );
  }
  return addresses;
}

export function fetchPinnedRuleSource(
  url: URL,
  init: RequestInit,
  addresses: string[],
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "GET",
        headers: Object.fromEntries(new Headers(init.headers)),
        signal: init.signal ?? undefined,
        // Prevent a second DNS lookup from rebinding a validated host to a private IP.
        lookup(_hostname, options, callback) {
          const candidates = addresses.map((address) => ({
            address,
            family: isIP(address),
          }));
          if (options.all) callback(null, candidates);
          else callback(null, candidates[0]!.address, candidates[0]!.family);
        },
      },
      (res) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (value !== undefined)
            headers.set(name, Array.isArray(value) ? value.join(", ") : value);
        }
        const status = res.statusCode ?? 500;
        if ([204, 205, 304].includes(status)) {
          res.resume();
          resolve(new Response(null, { status, headers }));
        } else {
          resolve(
            new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
              status,
              headers,
            }),
          );
        }
      },
    );
    req.on("error", reject);
    req.end();
  });
}
