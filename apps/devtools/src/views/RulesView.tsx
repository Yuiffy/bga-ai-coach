import { RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";

import type { RuleChunk } from "@bga-ai-coach/protocol";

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
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RuleChunk[]>([]);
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
      const result = (await api.discoverRules(identity)) as {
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

  const search = async () => {
    if (!gameSlug || !query.trim()) return;
    setBusy(true);
    setMessage(undefined);
    try {
      setResults((await api.searchRules(gameSlug, query.trim())).chunks);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Rule search failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Rules"
        description="Discover, index, and test the local rules source for the current game."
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

        <section className="section-block">
          <div className="section-heading">
            <h2>Search test</h2>
          </div>
          <form
            className="search-row"
            onSubmit={(event) => {
              event.preventDefault();
              void search();
            }}
          >
            <Search size={18} aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search a rule, icon, action, or phase"
              aria-label="Rule search query"
            />
            <button
              className="button primary"
              type="submit"
              disabled={!gameSlug || !query.trim() || busy}
            >
              Search
            </button>
          </form>
          {results.length ? (
            <div className="rule-results">
              {results.map((chunk) => (
                <article key={chunk.id}>
                  <div>
                    <h3>{chunk.title}</h3>
                    <span>{chunk.headingPath.join(" / ")}</span>
                  </div>
                  <p>{chunk.text}</p>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState>
              {query ? "No matching chunks." : "Search the current FTS5 index."}
            </EmptyState>
          )}
        </section>
      </div>
    </>
  );
}
