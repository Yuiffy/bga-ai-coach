interface Window {
  g_gamedatas?: Record<string, unknown>;
  gameui?: Record<string, unknown>;
}

declare const unsafeWindow: Window & typeof globalThis;

declare const GM:
  | {
      xmlHttpRequest(options: {
        method: string;
        url: string;
        headers?: Record<string, string>;
        data?: string;
        timeout?: number;
        onload(response: { status: number; responseText: string }): void;
        onerror(response: unknown): void;
        ontimeout(): void;
      }): { abort(): void } | void;
    }
  | undefined;
