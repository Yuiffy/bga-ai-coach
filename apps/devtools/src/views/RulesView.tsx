import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api";
import type { RulesResponse, ServerStatus } from "../types";
import {
  EmptyState,
  InlineNotice,
  PageHeader,
  StatusLabel,
} from "../components/ui";

export function RulesView({
  status,
  onRefresh,
}: {
  status?: ServerStatus;
  onRefresh(): void;
}) {
  const gameSlug = status?.latestContext?.identity.gameSlug;
  const [rules, setRules] = useState<RulesResponse>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    if (!gameSlug) {
      setRules(undefined);
      return;
    }
    void api
      .rules(gameSlug)
      .then(setRules)
      .catch((error: Error) => setMessage(error.message));
  }, [gameSlug, status?.rules?.chunkCount]);

  const discover = async () => {
    const identity = status?.latestContext?.identity;
    if (!identity) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = (await api.discoverRules(
        identity,
        status.latestContext?.visiblePage,
      )) as {
        message?: string;
        status: string;
      };
      setMessage(
        result.message ??
          (result.status === "indexed"
            ? "Rules indexed."
            : "Discovery complete."),
      );
      setRules(await api.rules(identity.gameSlug));
      onRefresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Rule discovery failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Rules"
        description="Inspect the complete rule bundle supplied to Coach for the current game."
        actions={
          <button
            className="button secondary"
            type="button"
            onClick={() => void discover()}
            disabled={!gameSlug || busy}
          >
            <RefreshCw size={16} aria-hidden="true" /> Discover
          </button>
        }
      />
      <div className="view-enter">
        <section className="section-block">
          <div className="section-heading">
            <h2>Index status</h2>
            <StatusLabel tone={rules?.status === "ready" ? "ok" : "warn"}>
              {rules?.status === "ready" ? "Ready" : "No rule source found"}
            </StatusLabel>
          </div>
          <div className="compact-stats">
            <span>
              <strong>{rules?.sourceCount ?? 0}</strong> sources
            </span>
            <span>
              <strong>{rules?.chunkCount ?? 0}</strong> chunks
            </span>
            <span>
              <strong>{gameSlug ?? "—"}</strong> game slug
            </span>
          </div>
          {message ? <InlineNotice>{message}</InlineNotice> : null}
          {rules?.sources.length ? (
            <div className="source-list">
              {rules.sources.map((source) => (
                <div className="source-row" key={source.id}>
                  <span className="source source-manual">{source.type}</span>
                  <div>
                    <strong>{source.title ?? source.id}</strong>
                    {source.url ? (
                      <a href={source.url} target="_blank" rel="noreferrer">
                        {source.url}
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState>
              No rule source found. Use Discover or add a manual source through
              the local API.
            </EmptyState>
          )}
        </section>
      </div>
    </>
  );
}
