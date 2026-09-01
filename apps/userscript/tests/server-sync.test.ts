import { describe, expect, it } from "vitest";

import { shouldResyncServer } from "../src/server-sync.js";

describe("userscript server synchronization", () => {
  it("resynchronizes after a disconnected poll", () => {
    expect(shouldResyncServer(false, 100, 100)).toBe(true);
  });

  it("resynchronizes when a fast server restart changes startedAt", () => {
    expect(shouldResyncServer(true, 100, 200)).toBe(true);
  });

  it("does not duplicate the initial observation on the first healthy poll", () => {
    expect(shouldResyncServer(true, undefined, 100)).toBe(false);
    expect(shouldResyncServer(true, 100, 100)).toBe(false);
  });
});
