import { KeyRound, Save } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api";
import { InlineNotice, PageHeader } from "../components/ui";

export function SettingsView({ onRefresh }: { onRefresh(): void }) {
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [clearApiKey, setClearApiKey] = useState(false);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.settings().then((settings) => {
      setBaseUrl(settings.baseUrl);
      setModel(settings.model);
      setHasApiKey(settings.hasApiKey);
    });
  }, []);

  const save = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      const settings = await api.saveSettings({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        ...(apiKey ? { apiKey } : {}),
        ...(clearApiKey ? { clearApiKey: true } : {}),
      });
      setHasApiKey(settings.hasApiKey);
      setApiKey("");
      setClearApiKey(false);
      setMessage("LLM settings saved locally.");
      onRefresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save settings.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Settings"
        description="OpenAI-compatible provider configuration stored by the local server."
      />
      <section className="settings-form view-enter">
        <div className="form-row">
          <label htmlFor="base-url">Base URL</label>
          <input
            id="base-url"
            type="url"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="http://127.0.0.1:11434"
          />
          <small>The server appends `/v1/chat/completions` when needed.</small>
        </div>
        <div className="form-row">
          <label htmlFor="model">Model</label>
          <input
            id="model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="local-model-name"
          />
        </div>
        <div className="form-row">
          <label htmlFor="api-key">API key</label>
          <div className="input-with-icon">
            <KeyRound size={17} aria-hidden="true" />
            <input
              id="api-key"
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                hasApiKey
                  ? "Stored · enter to replace"
                  : "Optional for local providers"
              }
              autoComplete="off"
            />
          </div>
          <small>
            The key is never returned by the API or placed in the BGA page.
          </small>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={clearApiKey}
            onChange={(event) => setClearApiKey(event.target.checked)}
          />
          <span>Clear the stored API key</span>
        </label>
        <button
          className="button primary"
          type="button"
          onClick={() => void save()}
          disabled={busy || (!baseUrl && Boolean(model))}
        >
          <Save size={16} aria-hidden="true" /> Save settings
        </button>
        {message ? <InlineNotice>{message}</InlineNotice> : null}
        <div className="settings-boundary">
          <strong>Provider boundary</strong>
          <span>
            Safe context, the complete indexed rule bundle, and the current
            Coach conversation leave this machine when an AI request is made.
          </span>
        </div>
      </section>
    </>
  );
}
