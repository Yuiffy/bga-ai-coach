import { MessageSquarePlus, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type {
  CoachConversation,
  CoachConversationMessage,
  CoachMode,
  GameIdentity,
  LLMUsage,
} from "@bga-ai-coach/protocol";

import { api } from "../api";
import type { ServerStatus } from "../types";
import { InlineNotice, PageHeader, Segmented } from "../components/ui";

export function AIView({ status }: { status?: ServerStatus }) {
  const [mode, setMode] = useState<CoachMode>("rules");
  const [question, setQuestion] = useState("");
  const [conversation, setConversation] = useState<CoachConversation>();
  const [pendingQuestion, setPendingQuestion] = useState<string>();
  const [usage, setUsage] = useState<LLMUsage>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const identity = status?.latestContext?.identity;
  const storageKey = identity ? conversationStorageKey(identity) : undefined;

  useEffect(() => {
    setConversation(undefined);
    setUsage(undefined);
    setError(undefined);
    if (!storageKey) return;
    const conversationId = readConversationId(storageKey);
    if (!conversationId) return;
    let cancelled = false;
    void api
      .coachConversation(conversationId)
      .then((restored) => {
        if (!cancelled) setConversation(restored);
      })
      .catch((caught: Error) => {
        if (caught.message === "Conversation not found.")
          clearConversationId(storageKey);
      });
    return () => {
      cancelled = true;
    };
  }, [storageKey]);

  useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [conversation?.messages.length, pendingQuestion, busy]);

  const ask = async () => {
    const prompt = question.trim();
    if (!identity || !prompt || busy) return;
    setBusy(true);
    setError(undefined);
    setPendingQuestion(prompt);
    setQuestion("");
    try {
      const response = await api.askCoach({
        mode,
        identity,
        question: prompt,
        ...(conversation ? { conversationId: conversation.id } : {}),
      });
      setConversation(response.conversation);
      setUsage(response.usage);
      if (storageKey) writeConversationId(storageKey, response.conversation.id);
    } catch (caught) {
      setQuestion(prompt);
      setError(
        caught instanceof Error ? caught.message : "Coach request failed.",
      );
    } finally {
      setPendingQuestion(undefined);
      setBusy(false);
    }
  };

  const startNewConversation = () => {
    setConversation(undefined);
    setUsage(undefined);
    setError(undefined);
    if (storageKey) clearConversationId(storageKey);
  };

  const ruleBundle = conversation?.ruleBundle;
  const gameLabel = identity?.displayName ?? identity?.gameSlug;

  return (
    <>
      <PageHeader
        title="Coach"
        description={
          gameLabel
            ? `${gameLabel}${identity?.tableId ? ` · table ${identity.tableId}` : ""}`
            : "Open a BGA table to begin."
        }
        actions={
          <button
            className="button secondary icon-button"
            type="button"
            onClick={startNewConversation}
            title="New conversation"
            aria-label="New conversation"
            disabled={!conversation}
          >
            <MessageSquarePlus size={17} aria-hidden="true" />
          </button>
        }
      />

      <section className="coach-workspace view-enter">
        <div className="coach-context-line">
          <span>{identity?.gameSlug ?? "No game"}</span>
          <span>
            {ruleBundle
              ? `${ruleBundle.chunkCount} rule sections · ${ruleBundle.characterCount.toLocaleString()} characters`
              : status?.rules?.status === "ready"
                ? `${status.rules.chunkCount} rule sections`
                : "Rules not loaded"}
          </span>
          {usage?.cachedPromptTokens ? (
            <span>
              {usage.cachedPromptTokens.toLocaleString()} cached tokens
            </span>
          ) : null}
        </div>

        <div
          className="coach-thread"
          ref={threadRef}
          role="log"
          aria-live="polite"
        >
          {conversation?.messages.length ? (
            conversation.messages.map((message) => (
              <ConversationMessage key={message.id} message={message} />
            ))
          ) : (
            <div className="coach-empty">
              <strong>No conversation yet</strong>
              <span>
                Ask about a rule, the current state, or a recent event.
              </span>
            </div>
          )}

          {pendingQuestion ? (
            <ConversationMessage
              message={{
                id: "pending-user",
                role: "user",
                content: pendingQuestion,
                mode,
                createdAt: Date.now(),
              }}
            />
          ) : null}
          {busy ? (
            <div
              className="coach-message assistant pending"
              aria-label="Coach is responding"
            >
              <div className="message-meta">Coach</div>
              <div className="typing-indicator" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            </div>
          ) : null}
        </div>

        <form
          className="coach-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void ask();
          }}
        >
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
          <div className="coach-input-row">
            <textarea
              id="ai-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  void ask();
                }
              }}
              rows={2}
              placeholder="Message Coach"
              aria-label="Message Coach"
              disabled={!identity || busy}
            />
            <button
              className="button primary coach-send"
              type="submit"
              disabled={!identity || busy || !question.trim()}
              title="Send"
              aria-label="Send message"
            >
              <Send size={17} aria-hidden="true" />
            </button>
          </div>
          {!status?.ai.baseUrl || !status.ai.model ? (
            <InlineNotice>
              Configure a Base URL and model in Settings.
            </InlineNotice>
          ) : null}
          {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        </form>
      </section>
    </>
  );
}

function ConversationMessage({
  message,
}: {
  message: CoachConversationMessage;
}) {
  return (
    <article className={`coach-message ${message.role}`}>
      <div className="message-meta">
        <span>{message.role === "assistant" ? "Coach" : "You"}</span>
        {message.mode ? <span>{message.mode}</span> : null}
        <time>{new Date(message.createdAt).toLocaleTimeString()}</time>
      </div>
      <div className="message-content">{message.content}</div>
      {message.citations?.length ? (
        <div className="message-citations">
          {message.citations.map((citation) =>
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
    </article>
  );
}

function conversationStorageKey(identity: GameIdentity): string {
  return `bga-ai-coach:conversation:${identity.gameSlug}:${identity.tableId ?? "-"}`;
}

function readConversationId(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeConversationId(key: string, id: string): void {
  try {
    localStorage.setItem(key, id);
  } catch {
    // Conversation still remains available for this mounted view.
  }
}

function clearConversationId(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore unavailable browser storage.
  }
}
