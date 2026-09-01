import { isAbsolute, resolve } from "node:path";

import arnakMod from "@bga-ai-coach/mod-arnak";
import type { ParserMod } from "@bga-ai-coach/mod-sdk";
import yroMod from "@bga-ai-coach/mod-yro";
import type { GenericEvent } from "@bga-ai-coach/protocol";

import { loadReplayBundle } from "../services/replay-service.js";
import { replayDirectoryArgument } from "./replay-arguments.js";

const directoryArgument = replayDirectoryArgument(process.argv.slice(2));
if (!directoryArgument) {
  console.error("Usage: pnpm replay -- <session-directory>");
  process.exitCode = 1;
} else {
  const launchDirectory = process.env.INIT_CWD ?? process.cwd();
  const replayDirectory = isAbsolute(directoryArgument)
    ? directoryArgument
    : resolve(launchDirectory, directoryArgument);
  const bundle = await loadReplayBundle(replayDirectory);
  const parser = (
    bundle.manifest.identity.gameSlug === "arnak"
      ? arnakMod.parser
      : bundle.manifest.identity.gameSlug === "yro"
        ? yroMod.parser
        : undefined
  ) as ParserMod<unknown> | undefined;
  let modState: unknown;

  console.log(
    `Replay ${bundle.manifest.sessionId}: ${bundle.manifest.identity.gameSlug}, ${bundle.events.length} events`,
  );
  for (const [index, event] of bundle.events.entries()) {
    if (parser && event.safe) {
      const observation = parser.requiresRawObservation ? event : undefined;
      if (modState === undefined)
        modState = parser.createInitialState(event.safe, observation).state;
      else {
        const genericEvent: GenericEvent = {
          id: event.id,
          timestamp: event.timestamp,
          source: event.source,
          ...(event.eventName ? { eventName: event.eventName } : {}),
          ...(event.endpoint ? { endpoint: event.endpoint } : {}),
        };
        modState = parser.applyEvent(
          modState,
          genericEvent,
          event.safe,
          observation,
        ).state;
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
