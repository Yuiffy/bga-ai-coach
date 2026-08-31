import { ShieldCheck } from "lucide-react";

import type { ServerStatus } from "../types";
import {
  EmptyState,
  MetricRow,
  PageHeader,
  StatusLabel,
} from "../components/ui";

export function OverviewView({ status }: { status?: ServerStatus }) {
  const context = status?.latestContext;
  const recentEvents = context?.recentEvents.slice(-6).reverse() ?? [];
  return (
    <>
      <PageHeader
        title="Overview"
        description="Current local connection, game identity, and coach readiness."
      />
      {!status ? (
        <EmptyState>Local server unavailable at 127.0.0.1:43127.</EmptyState>
      ) : (
        <div className="overview-layout view-enter">
          <section className="overview-primary" aria-label="Current status">
            <div className="section-heading">
              <h2>Current table</h2>
              <StatusLabel
                tone={status.connection === "connected" ? "ok" : "muted"}
              >
                {status.connection === "connected"
                  ? "Connected"
                  : "Waiting for BGA"}
              </StatusLabel>
            </div>
            <div className="metric-list">
              <MetricRow
                label="Game"
                value={
                  context?.identity.displayName ??
                  context?.identity.gameSlug ??
                  "Not detected"
                }
                detail={context?.identity.gameSlug}
              />
              <MetricRow
                label="Table"
                value={context?.identity.tableId ?? "Unknown"}
                detail={
                  context?.identity.playerId
                    ? `Player ${context.identity.playerId}`
                    : undefined
                }
              />
              <MetricRow
                label="Rules"
                value={
                  status.rules?.status === "ready" ? "Indexed" : "No source"
                }
                detail={
                  status.rules
                    ? `${status.rules.chunkCount} chunks · ${status.rules.sourceCount} sources`
                    : "Waiting for a game"
                }
              />
              <MetricRow
                label="Current Mod"
                value={
                  status.currentMod?.manifest.displayName ?? "Generic Mode"
                }
                detail={
                  status.currentMod?.capabilities.join(" · ") ??
                  "No game-specific parser required"
                }
              />
              <MetricRow
                label="Captured events"
                value={status.capture.eventCount}
                detail={
                  status.capture.active
                    ? `${status.capture.sessionCount} table session${status.capture.sessionCount === 1 ? "" : "s"} active`
                    : "Raw persistence off"
                }
              />
              <MetricRow
                label="AI provider"
                value={
                  status.ai.baseUrl && status.ai.model
                    ? "Configured"
                    : "Not configured"
                }
                detail={status.ai.model || "Open Settings to configure"}
              />
            </div>
            <div className="privacy-line">
              <ShieldCheck size={18} aria-hidden="true" />
              <span>
                {status.privacy.localOnly
                  ? "Loopback binding confirmed."
                  : "Server is not bound exclusively to loopback."}{" "}
                Raw persistence is{" "}
                {status.privacy.rawPersistence ? "active" : "off"}.
              </span>
            </div>
          </section>

          <section className="overview-activity" aria-label="Recent activity">
            <div className="section-heading">
              <h2>Recent activity</h2>
              <span className="subtle">{recentEvents.length} shown</span>
            </div>
            {recentEvents.length ? (
              <ol className="activity-list">
                {recentEvents.map((event) => (
                  <li key={event.id}>
                    <span className={`source source-${event.source}`}>
                      {event.source}
                    </span>
                    <div>
                      <strong>
                        {event.eventName ?? event.summary ?? "Observed update"}
                      </strong>
                      <time dateTime={new Date(event.timestamp).toISOString()}>
                        {formatTime(event.timestamp)}
                      </time>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState>
                Open a BGA game to receive visible events.
              </EmptyState>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(timestamp));
}
