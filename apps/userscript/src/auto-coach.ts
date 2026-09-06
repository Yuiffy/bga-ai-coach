import type {
  CoachNarration,
  GenericGameContext,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";

const NOISE_FIELD =
  /(?:timer|clock|countdown|timeleft|time_left|thinking|latency|ping)/i;

export function teachingSignature(page: VisiblePageSnapshot): string {
  return JSON.stringify({
    fields: Object.entries(page.fields ?? {})
      .filter(([key]) => !NOISE_FIELD.test(key))
      .sort(([a], [b]) => a.localeCompare(b)),
    actions: page.actions
      ?.filter((action) => action.kind !== "link")
      .map(({ id, label, enabled }) => ({ id, label, enabled })),
    visuals: page.visuals?.map((visual) => ({
      key: visual.key,
      container: visual.containerId,
      sprite: visual.asset.sprite,
      text: visual.text,
      label: visual.label,
    })),
  });
}

export class AutoCoach {
  #scope = "";
  #previous?: GenericGameContext;
  #seenLogs = new Set<string>();
  #changes: string[] = [];
  #introduced = false;
  #dirtyAt = 0;
  #changedAt = 0;
  #lastFinished = 0;
  #retryAt = 0;

  reset(scope: string, introduced = false): void {
    this.#scope = scope;
    this.#previous = undefined;
    this.#seenLogs.clear();
    this.#changes = [];
    this.#introduced = introduced;
    this.#dirtyAt = this.#changedAt = this.#lastFinished = this.#retryAt = 0;
  }

  restoreIntroduction(introduced: boolean): void {
    this.#introduced = introduced;
  }

  observe(context: GenericGameContext, now: number): void {
    if (
      `${context.identity.gameSlug}:${context.identity.tableId ?? "-"}` !==
      this.#scope
    )
      return;
    const previous = this.#previous;
    this.#previous = context;
    const newLogs = (context.visiblePage.logs ?? []).filter(
      (log) => !this.#seenLogs.has(`${log.id}:${log.text}`),
    );
    for (const log of context.visiblePage.logs ?? [])
      this.#seenLogs.add(`${log.id}:${log.text}`);
    if (this.#seenLogs.size > 400)
      this.#seenLogs = new Set([...this.#seenLogs].slice(-200));
    if (!previous) {
      this.#dirtyAt = this.#changedAt = now;
      return;
    }
    const changes = newLogs.map((log) => `Visible log: ${log.text}`);
    for (const [key, value] of Object.entries(
      context.visiblePage.fields ?? {},
    )) {
      if (
        !NOISE_FIELD.test(key) &&
        previous.visiblePage.fields?.[key] !== value
      )
        changes.push(
          `${key}: ${previous.visiblePage.fields?.[key] ?? "unknown"} -> ${value}`,
        );
    }
    if (
      teachingSignature(previous.visiblePage) !==
        teachingSignature(context.visiblePage) &&
      !changes.length
    )
      changes.push(
        "Visible options or board elements changed; explain only what the current context establishes.",
      );
    if (!changes.length) return;
    if (!this.#changes.length) this.#dirtyAt = now;
    this.#changedAt = now;
    this.#changes = [...this.#changes, ...changes]
      .slice(-40)
      .map((change) => change.slice(0, 1_000));
  }

  take(
    now: number,
    interval: number,
    detail: CoachNarration["detail"],
  ): CoachNarration | undefined {
    if (
      !this.#previous ||
      now < this.#retryAt ||
      now - this.#lastFinished < interval
    )
      return;
    const page = this.#previous.visiblePage;
    if (
      !page.text &&
      !page.actions?.length &&
      !page.logs?.length &&
      !Object.keys(page.fields ?? {}).length
    )
      return;
    if (now - this.#changedAt < 1_200 && now - this.#dirtyAt < 4_000) return;
    if (this.#introduced && !this.#changes.length) return;
    const narration: CoachNarration = {
      kind: this.#introduced ? "update" : "introduction",
      detail,
      changes: this.#changes,
    };
    this.#changes = [];
    return narration;
  }

  finish(narration: CoachNarration, now: number): void {
    if (narration.kind === "introduction") this.#introduced = true;
    this.#lastFinished = now;
    this.#retryAt = 0;
  }

  retry(narration: CoachNarration, now: number, failed = false): void {
    this.#changes = [...narration.changes, ...this.#changes].slice(-40);
    this.#retryAt = now + (failed ? 30_000 : 8_000);
  }

  get pendingCount(): number {
    return this.#changes.length;
  }
}
