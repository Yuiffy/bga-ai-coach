import { Play, RotateCcw, StepForward } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { api } from "../api";
import type { CaptureManifest, ReplayFrame } from "../types";
import {
  EmptyState,
  InlineNotice,
  JsonView,
  PageHeader,
} from "../components/ui";

export function ReplayView({ onRefresh }: { onRefresh(): void }) {
  const [sessions, setSessions] = useState<CaptureManifest[]>([]);
  const [selection, setSelection] = useState("");
  const [frame, setFrame] = useState<ReplayFrame>();
  const [message, setMessage] = useState<string>();
  const selected = useMemo(
    () =>
      sessions.find(
        (session) =>
          `${session.identity.gameSlug}/${session.sessionId}` === selection,
      ),
    [selection, sessions],
  );

  useEffect(() => {
    void api.sessions().then((result) => {
      setSessions(result.sessions);
      const first = result.sessions[0];
      if (first)
        setSelection(
          (current) =>
            current || `${first.identity.gameSlug}/${first.sessionId}`,
        );
    });
  }, []);

  const load = async () => {
    if (!selected) return;
    try {
      const result = await api.replayLoad(
        selected.identity.gameSlug,
        selected.sessionId,
      );
      setFrame(result.frame);
      setMessage(undefined);
      onRefresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not load replay.",
      );
    }
  };

  const step = async () => {
    try {
      setFrame(await api.replayStep());
      onRefresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not step replay.",
      );
    }
  };

  const reset = async () => {
    try {
      setFrame(await api.replayReset());
      onRefresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not reset replay.",
      );
    }
  };

  return (
    <>
      <PageHeader
        title="Replay"
        description="Step through captured evidence without reopening or replaying actions on BGA."
      />
      <div className="view-enter">
        <section className="replay-toolbar">
          <select
            value={selection}
            onChange={(event) => setSelection(event.target.value)}
            aria-label="Capture session"
          >
            {sessions.map((session) => (
              <option
                key={session.sessionId}
                value={`${session.identity.gameSlug}/${session.sessionId}`}
              >
                {session.identity.gameSlug} ·{" "}
                {new Date(session.startedAt).toLocaleString()} ·{" "}
                {session.eventCount} events
              </option>
            ))}
          </select>
          <button
            className="button secondary"
            type="button"
            onClick={() => void load()}
            disabled={!selected}
          >
            <Play size={16} aria-hidden="true" /> Load
          </button>
          <button
            className="button icon-button"
            type="button"
            onClick={() => void reset()}
            disabled={!frame}
            aria-label="Reset replay"
            title="Reset replay"
          >
            <RotateCcw size={17} aria-hidden="true" />
          </button>
          <button
            className="button primary"
            type="button"
            onClick={() => void step()}
            disabled={!frame || frame.index >= frame.total}
          >
            <StepForward size={16} aria-hidden="true" /> Step
          </button>
          <span className="replay-count">
            {frame ? `${frame.index} / ${frame.total}` : "Not loaded"}
          </span>
        </section>
        {message ? <InlineNotice tone="error">{message}</InlineNotice> : null}
        {frame ? (
          <div className="replay-columns">
            <section>
              <h2>Raw event</h2>
              <JsonView
                value={frame.event?.raw}
                empty="Initial state or no raw payload."
              />
            </section>
            <section>
              <h2>Safe state</h2>
              <JsonView value={frame.safeState} />
            </section>
            <section>
              <h2>Mod state</h2>
              <JsonView
                value={frame.modState}
                empty="No parser state at this frame."
              />
            </section>
          </div>
        ) : (
          <EmptyState>
            {sessions.length
              ? "Load a session to begin."
              : "No capture sessions are available."}
          </EmptyState>
        )}
      </div>
    </>
  );
}
