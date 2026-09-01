import { describe, expect, it } from "vitest";

import { replayDirectoryArgument } from "../src/cli/replay-arguments.js";

describe("Replay CLI arguments", () => {
  it("accepts direct and pnpm separator forms", () => {
    expect(replayDirectoryArgument(["sessions/yro/example"])).toBe(
      "sessions/yro/example",
    );
    expect(replayDirectoryArgument(["--", "sessions/yro/example"])).toBe(
      "sessions/yro/example",
    );
    expect(replayDirectoryArgument([])).toBeUndefined();
  });
});
