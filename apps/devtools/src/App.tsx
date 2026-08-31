import { useCallback, useEffect, useState } from "react";

import { api, statusWebSocket } from "./api";
import { Nav, tabs, type TabId } from "./components/Nav";
import type { ServerStatus } from "./types";
import { AIView } from "./views/AIView";
import { CaptureView } from "./views/CaptureView";
import { ContextView } from "./views/ContextView";
import { EventsView } from "./views/EventsView";
import { ModsView } from "./views/ModsView";
import { OverviewView } from "./views/OverviewView";
import { ReplayView } from "./views/ReplayView";
import { RulesView } from "./views/RulesView";
import { SettingsView } from "./views/SettingsView";

export function App() {
  const [tab, setTabState] = useState<TabId>(tabFromHash());
  const [status, setStatus] = useState<ServerStatus>();
  const [revision, setRevision] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<number>();

  const refresh = useCallback(() => {
    void api
      .status()
      .then((next) => {
        setStatus(next);
        setLastUpdated(Date.now());
        setRevision((value) => value + 1);
      })
      .catch(() => setStatus(undefined));
  }, []);

  useEffect(() => {
    refresh();
    const interval = window.setInterval(refresh, 5_000);
    const closeSocket = statusWebSocket(refresh);
    return () => {
      window.clearInterval(interval);
      closeSocket();
    };
  }, [refresh]);

  useEffect(() => {
    const onHash = () => setTabState(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const setTab = (value: TabId) => {
    setTabState(value);
    history.replaceState(null, "", `#${value}`);
  };

  return (
    <div className="app-shell">
      <Nav active={tab} onChange={setTab} />
      <main className="workspace">
        <div className="workspace-status">
          <span className={status ? "live-dot connected" : "live-dot"} />
          <span>
            {status
              ? `Local server v${status.version}`
              : "Local server unavailable"}
          </span>
          <span className="status-spacer" />
          <span>
            {status?.latestContext?.identity.gameSlug ?? "No game detected"}
          </span>
          <span>
            {lastUpdated
              ? `Updated ${new Date(lastUpdated).toLocaleTimeString()}`
              : "Waiting"}
          </span>
        </div>
        <div className="workspace-content" key={tab}>
          {renderTab(tab, status, revision, refresh)}
        </div>
      </main>
    </div>
  );
}

function renderTab(
  tab: TabId,
  status: ServerStatus | undefined,
  revision: number,
  refresh: () => void,
) {
  switch (tab) {
    case "overview":
      return <OverviewView status={status} />;
    case "rules":
      return <RulesView status={status} onRefresh={refresh} />;
    case "context":
      return <ContextView status={status} />;
    case "events":
      return <EventsView revision={revision} />;
    case "capture":
      return <CaptureView status={status} onRefresh={refresh} />;
    case "replay":
      return <ReplayView onRefresh={refresh} />;
    case "mods":
      return <ModsView status={status} />;
    case "ai":
      return <AIView status={status} />;
    case "settings":
      return <SettingsView onRefresh={refresh} />;
  }
}

function tabFromHash(): TabId {
  const candidate = location.hash.slice(1);
  return tabs.some((tab) => tab.id === candidate)
    ? (candidate as TabId)
    : "overview";
}
