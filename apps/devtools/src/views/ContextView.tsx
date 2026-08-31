import { useState } from "react";

import type { ServerStatus } from "../types";
import { JsonView, PageHeader, Segmented } from "../components/ui";

type ContextLayer = "raw" | "generic" | "safe" | "mod";

export function ContextView({ status }: { status?: ServerStatus }) {
  const [layer, setLayer] = useState<ContextLayer>("safe");
  const raw = status?.replay?.frame?.event?.raw;
  const value =
    layer === "raw"
      ? raw
      : layer === "mod"
        ? (status?.currentMod?.state ?? status?.replay?.frame?.modState)
        : status?.latestContext;
  return (
    <>
      <PageHeader
        title="Game Context"
        description="Inspect the visibility boundary consumed by Generic Mode and the active Mod."
        actions={
          <Segmented<ContextLayer>
            label="Context layer"
            value={layer}
            onChange={setLayer}
            options={[
              { value: "raw", label: "Raw" },
              { value: "generic", label: "Generic" },
              { value: "safe", label: "Safe" },
              { value: "mod", label: "Mod" },
            ]}
          />
        }
      />
      <section className="section-block view-enter">
        <div className="context-note">
          {layer === "raw"
            ? "Raw data is available only from an explicitly loaded Capture replay."
            : layer === "generic"
              ? "Generic context contains bounded visible page data and redacted event metadata."
              : layer === "safe"
                ? "This is the context permitted across the AI provider boundary."
                : "Mod state contains only parser output accepted by visibility claims."}
        </div>
        <JsonView
          value={value}
          empty={
            layer === "raw"
              ? "Load a Capture in Replay to inspect raw data."
              : "No context available."
          }
        />
      </section>
    </>
  );
}
