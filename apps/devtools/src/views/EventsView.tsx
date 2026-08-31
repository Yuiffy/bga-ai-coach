import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import type { GenericEvent } from "@bga-ai-coach/protocol";

import { api } from "../api";
import { EmptyState, PageHeader } from "../components/ui";

export function EventsView({ revision }: { revision: number }) {
  const [events, setEvents] = useState<GenericEvent[]>([]);
  const [expanded, setExpanded] = useState<string>();

  const refresh = () =>
    void api
      .events()
      .then((result) => setEvents(result.events))
      .catch(() => setEvents([]));
  useEffect(refresh, [revision]);

  return (
    <>
      <PageHeader
        title="Events"
        description="Recent redacted metadata from existing page traffic and visible DOM changes."
        actions={
          <button
            className="button icon-button"
            type="button"
            title="Refresh events"
            aria-label="Refresh events"
            onClick={refresh}
          >
            <RefreshCw size={17} aria-hidden="true" />
          </button>
        }
      />
      <section className="section-block view-enter">
        {events.length ? (
          <div className="event-table" role="table" aria-label="Recent events">
            <div className="event-head" role="row">
              <span>Source</span>
              <span>Type</span>
              <span>Time</span>
              <span aria-hidden="true" />
            </div>
            {[...events].reverse().map((event) => {
              const isExpanded = expanded === event.id;
              return (
                <div className="event-entry" key={event.id}>
                  <button
                    className="event-row"
                    type="button"
                    onClick={() =>
                      setExpanded(isExpanded ? undefined : event.id)
                    }
                    aria-expanded={isExpanded}
                  >
                    <span className={`source source-${event.source}`}>
                      {event.source}
                    </span>
                    <span>
                      {event.eventName ?? event.summary ?? "Observed update"}
                    </span>
                    <time>
                      {new Date(event.timestamp).toLocaleTimeString()}
                    </time>
                    {isExpanded ? (
                      <ChevronDown size={16} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                  {isExpanded ? (
                    <pre>{JSON.stringify(event, null, 2)}</pre>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState>
            No events received. Open a BGA table with the userscript installed.
          </EmptyState>
        )}
      </section>
    </>
  );
}
