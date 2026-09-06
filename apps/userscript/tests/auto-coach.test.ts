import { describe, expect, it } from "vitest";
import type {
  GenericGameContext,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";
import { AutoCoach } from "../src/auto-coach.js";

const context = (
  visiblePage: VisiblePageSnapshot,
  tableId = "42",
): GenericGameContext => ({
  identity: { platform: "bga", gameSlug: "yro", tableId },
  visiblePage,
  recentEvents: [],
});

describe("automatic commentary scheduling", () => {
  it("waits for useful settled state and introduces each new scope", () => {
    const coach = new AutoCoach();
    coach.reset("yro:42");
    coach.observe(context({}), 10_000);
    expect(coach.take(12_000, 8_000, "normal")).toBeUndefined();
    coach.observe(context({ text: "Choose a card" }), 13_000);
    const first = coach.take(14_500, 8_000, "normal")!;
    expect(first.kind).toBe("introduction");
    coach.finish(first, 15_000);
    expect(coach.take(30_000, 8_000, "normal")).toBeUndefined();
    coach.reset("yro:43");
    coach.observe(context({ text: "Another table" }, "43"), 31_000);
    expect(coach.take(33_000, 8_000, "normal")?.kind).toBe("introduction");
  });

  it("ignores clocks, polling, visual positions and other tables", () => {
    const coach = new AutoCoach();
    coach.reset("yro:42", true);
    coach.observe(context({ fields: { round: 1, player_clock: 60 } }), 10_000);
    coach.observe(context({ fields: { round: 1, player_clock: 59 } }), 11_000);
    coach.observe(context({ fields: { round: 2 } }, "99"), 12_000);
    expect(coach.take(30_000, 8_000, "normal")).toBeUndefined();
  });

  it("coalesces successive player logs and retains changes arriving during a reply", () => {
    const coach = new AutoCoach();
    coach.reset("yro:42", true);
    coach.observe(context({ fields: { round: 1 } }), 10_000);
    coach.observe(
      context({
        fields: { round: 1 },
        logs: [{ id: "a", text: "You recruited" }],
      }),
      12_000,
    );
    coach.observe(
      context({
        fields: { round: 1 },
        logs: [
          { id: "a", text: "You recruited" },
          { id: "b", text: "Bob passed" },
        ],
      }),
      12_500,
    );
    expect(coach.take(13_000, 8_000, "normal")).toBeUndefined();
    const update = coach.take(14_000, 8_000, "normal")!;
    expect(update.changes).toEqual([
      "Visible log: You recruited",
      "Visible log: Bob passed",
    ]);
    coach.observe(context({ fields: { round: 2 } }), 15_000);
    coach.finish(update, 16_000);
    expect(coach.take(17_000, 8_000, "normal")).toBeUndefined();
    expect(coach.take(24_000, 8_000, "normal")?.changes).toEqual([
      "round: 1 -> 2",
    ]);
  });

  it("restores interrupted changes without repeating old logs", () => {
    const coach = new AutoCoach();
    coach.reset("yro:42", true);
    coach.observe(
      context({ text: "Board", logs: [{ id: "old", text: "Old action" }] }),
      10_000,
    );
    coach.observe(
      context({
        fields: { round: 2 },
        logs: [
          { id: "old", text: "Old action" },
          { id: "new", text: "New action" },
        ],
      }),
      11_000,
    );
    const update = coach.take(13_000, 8_000, "brief")!;
    coach.retry(update, 14_000, true);
    expect(coach.take(20_000, 8_000, "brief")).toBeUndefined();
    expect(coach.take(45_000, 8_000, "brief")?.changes).toEqual(update.changes);
    expect(update.changes.join(" ")).not.toContain("Old action");
  });
});
