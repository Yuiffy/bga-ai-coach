import { Check, Minus, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api";
import type { ModSummary, ServerStatus } from "../types";
import { EmptyState, PageHeader, StatusLabel } from "../components/ui";

const capabilityNames = ["rules", "parser", "derived", "strategy"];

export function ModsView({ status }: { status?: ServerStatus }) {
  const [mods, setMods] = useState<ModSummary[]>([]);
  const refresh = () => void api.mods().then((result) => setMods(result.mods));
  useEffect(refresh, []);

  return (
    <>
      <PageHeader
        title="Mods"
        description="Optional game-specific capabilities loaded on top of Generic Mode."
        actions={
          <button
            className="button icon-button"
            type="button"
            onClick={refresh}
            title="Refresh Mods"
            aria-label="Refresh Mods"
          >
            <RefreshCw size={17} aria-hidden="true" />
          </button>
        }
      />
      <section className="section-block view-enter">
        {mods.length ? (
          <div className="mods-table">
            <div className="mods-head">
              <span>Game</span>
              {capabilityNames.map((name) => (
                <span key={name}>{name}</span>
              ))}
              <span>Evidence</span>
            </div>
            {mods.map((mod) => (
              <div className="mod-row" key={mod.manifest.id}>
                <div>
                  <strong>{mod.manifest.displayName}</strong>
                  <span>
                    {mod.manifest.gameSlug} · v{mod.manifest.version}
                  </span>
                </div>
                {capabilityNames.map((name) => (
                  <span
                    key={name}
                    className={
                      mod.capabilities.includes(name)
                        ? "capability-on"
                        : "capability-off"
                    }
                    title={`${name}: ${mod.capabilities.includes(name) ? "available" : "not provided"}`}
                  >
                    {mod.capabilities.includes(name) ? (
                      <Check size={17} />
                    ) : (
                      <Minus size={17} />
                    )}
                  </span>
                ))}
                <StatusLabel
                  tone={
                    mod.manifest.evidenceStatus === "capture-verified"
                      ? "ok"
                      : "warn"
                  }
                >
                  {mod.manifest.evidenceStatus}
                </StatusLabel>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState>
            No Mods registered. Generic Mode remains available.
          </EmptyState>
        )}
        <div className="current-mod-line">
          Current game:{" "}
          <strong>
            {status?.currentMod?.manifest.displayName ?? "Generic Mode"}
          </strong>
        </div>
      </section>
    </>
  );
}
