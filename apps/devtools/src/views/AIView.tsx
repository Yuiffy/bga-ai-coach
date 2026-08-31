import { Send } from "lucide-react";
import { useState } from "react";

import type { CoachAskResponse, CoachMode } from "@bga-ai-coach/protocol";

import { api } from "../api";
import type { ServerStatus } from "../types";
import {
  EmptyState,
  InlineNotice,
  PageHeader,
  Segmented,
} from "../components/ui";

export function AIView({ status }: { status?: ServerStatus }) {
  const [mode, setMode] = useState<CoachMode>("rules");
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<CoachAskResponse>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const identity = status?.latestContext?.identity;

  const ask = async () => {
    if (!identity || (mode === "rules" && !question.trim())) return;
    setBusy(true);
    setError(undefined);
    try {
      setResult(
        await api.askCoach({
          mode,
          identity,
          ...(question.trim() ? { question: question.trim() } : {}),
        }),
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Coach request failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="AI"
        description="Send only filtered context and retrieved rule chunks to the configured provider."
        actions={
          <Segmented<CoachMode>
            value={mode}
            onChange={setMode}
            label="Coach mode"
            options={[
              { value: "rules", label: "Rules" },
              { value: "explain", label: "Explain" },
              { value: "hint", label: "Hint" },
            ]}
          />
        }
      />
      <div className="ai-layout view-enter">
        <section className="ai-compose">
          <label htmlFor="ai-question">
            {mode === "rules" ? "Rules question" : "Optional focus"}
          </label>
          <textarea
            id="ai-question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            rows={6}
            placeholder={
              mode === "rules"
                ? "When can I use this action?"
                : "Phase, recent event, or concept"
            }
          />
          <button
            className="button primary wide"
            type="button"
            onClick={() => void ask()}
            disabled={
              !identity || busy || (mode === "rules" && !question.trim())
            }
          >
            <Send size={16} aria-hidden="true" />{" "}
            {busy ? "Waiting…" : "Ask Coach"}
          </button>
          {!status?.ai.baseUrl || !status.ai.model ? (
            <InlineNotice>
              Configure a Base URL and model in Settings.
            </InlineNotice>
          ) : null}
          {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        </section>
        <section className="ai-response" aria-live="polite">
          <div className="section-heading">
            <h2>Response</h2>
            <span className="subtle">{mode}</span>
          </div>
          {result ? (
            <>
              <div className="answer-text">{result.answer}</div>
              {result.citations.length ? (
                <div className="citation-list">
                  <span>Retrieved sources</span>
                  {result.citations.map((citation) =>
                    citation.sourceUrl ? (
                      <a
                        key={citation.chunkId}
                        href={citation.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {citation.title}
                      </a>
                    ) : (
                      <span key={citation.chunkId}>{citation.title}</span>
                    ),
                  )}
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState>No response yet.</EmptyState>
          )}
        </section>
      </div>
    </>
  );
}
