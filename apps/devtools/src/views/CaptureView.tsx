import { Download, Radio, Square } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api";
import type { CaptureManifest, CaptureStatus, ServerStatus } from "../types";
import {
  EmptyState,
  InlineNotice,
  PageHeader,
  StatusLabel,
} from "../components/ui";

export function CaptureView({
  status,
  onRefresh,
}: {
  status?: ServerStatus;
  onRefresh(): void;
}) {
  const [sessions, setSessions] = useState<CaptureManifest[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const capture = status?.capture;

  const loadSessions = () =>
    void api.sessions().then((result) => setSessions(result.sessions));
  useEffect(loadSessions, [capture?.active, capture?.eventCount]);

  const start = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      await api.captureStart();
      setMessage(
        "Developer Capture is armed for every open or newly opened BGA table.",
      );
      onRefresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not start capture.",
      );
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      const result: CaptureStatus = await api.captureStop();
      setMessage(
        result.sessionCount
          ? `Capture stopped. Saved ${result.sessionCount} table session${result.sessionCount === 1 ? "" : "s"}.`
          : "Capture stopped without receiving any table events.",
      );
      onRefresh();
      loadSessions();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not stop capture.",
      );
    } finally {
      setBusy(false);
    }
  };

  const exportPath = async () => {
    const result = await api.captureExport();
    setMessage(
      result.sessionDirectories.length
        ? result.sessionDirectories.join(" | ")
        : result.message,
    );
  };

  return (
    <>
      <PageHeader
        title="Capture"
        description="Opt-in raw recording across every open BGA table, stored as one session per table."
        actions={
          capture?.active ? (
            <button
              className="button danger"
              type="button"
              onClick={() => void stop()}
              disabled={busy}
            >
              <Square size={15} fill="currentColor" aria-hidden="true" /> Stop
            </button>
          ) : (
            <button
              className="button primary"
              type="button"
              onClick={() => void start()}
              disabled={busy || !status}
            >
              <Radio size={16} aria-hidden="true" /> Start
            </button>
          )
        }
      />
      <div className="view-enter">
        <section className="section-block capture-state">
          <div className="section-heading">
            <h2>Recorder</h2>
            <StatusLabel tone={capture?.active ? "warn" : "muted"}>
              {capture?.active ? "Recording all tables" : "Raw persistence off"}
            </StatusLabel>
          </div>
          <dl className="capture-details">
            <div>
              <dt>Scope</dt>
              <dd>All BGA tables</dd>
            </div>
            <div>
              <dt>Table sessions</dt>
              <dd>{capture?.sessionCount ?? 0}</dd>
            </div>
            <div>
              <dt>Total events</dt>
              <dd>{capture?.eventCount ?? 0}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd>
                {capture?.startedAt
                  ? new Date(capture.startedAt).toLocaleString()
                  : "—"}
              </dd>
            </div>
          </dl>
          <p className="privacy-warning">
            Captures may contain player names, table identifiers, chat, or other
            visible data. Review and redact before sharing.
          </p>
          {message ? <InlineNotice>{message}</InlineNotice> : null}
        </section>

        <section className="section-block">
          <div className="section-heading">
            <h2>Local sessions</h2>
            <button
              className="button icon-button"
              type="button"
              onClick={() => void exportPath()}
              title="Show capture directories"
              aria-label="Show capture directories"
            >
              <Download size={17} aria-hidden="true" />
            </button>
          </div>
          {sessions.length ? (
            <div className="session-list">
              {sessions.map((session) => (
                <div className="session-row" key={session.sessionId}>
                  <time>{new Date(session.startedAt).toLocaleString()}</time>
                  <strong>
                    {session.identity.gameSlug} · table{" "}
                    {session.identity.tableId ?? "—"}
                  </strong>
                  <span>{session.eventCount} events</span>
                  <span>{session.status}</span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState>No local capture sessions.</EmptyState>
          )}
        </section>
      </div>
    </>
  );
}
