import { resolve } from "node:path";

import arnakMod, { type ArnakState } from "@bga-ai-coach/mod-arnak";
import type { GenericEvent } from "@bga-ai-coach/protocol";

import { loadReplayBundle } from "../services/replay-service.js";

const directoryArgument = process.argv[2];
if (!directoryArgument) {
  console.error("Usage: pnpm replay -- <session-directory>");
  process.exitCode = 1;
} else {
  const bundle = await loadReplayBundle(resolve(directoryArgument));
  const parser =
    bundle.manifest.identity.gameSlug === "arnak" ? arnakMod.parser : undefined;
  let modState: ArnakState | undefined;

  console.log(
    `Replay ${bundle.manifest.sessionId}: ${bundle.manifest.identity.gameSlug}, ${bundle.events.length} events`,
  );
  for (const [index, event] of bundle.events.entries()) {
    if (parser && event.safe) {
      if (modState === undefined)
        modState = parser.createInitialState(event.safe).state;
      else {
        const genericEvent: GenericEvent = {
          id: event.id,
          timestamp: event.timestamp,
          source: event.source,
          ...(event.eventName ? { eventName: event.eventName } : {}),
          ...(event.endpoint ? { endpoint: event.endpoint } : {}),
        };
        modState = parser.applyEvent(modState, genericEvent, event.safe).state;
      }
    }
    const changeCount = event.changedVisibleFields?.length ?? 0;
    console.log(
      `${String(index + 1).padStart(6, "0")} ${event.source.padEnd(8)} ${event.eventName ?? event.endpoint ?? "visible update"} (${changeCount} visible changes)`,
    );
  }
  if (modState !== undefined)
    console.log(`Final Mod state:\n${JSON.stringify(modState, null, 2)}`);
}
