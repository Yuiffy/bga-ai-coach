import {
  Bot,
  Braces,
  BrainCircuit,
  CircleGauge,
  CirclePlay,
  DatabaseZap,
  History,
  ScrollText,
  Settings,
} from "lucide-react";

export const tabs = [
  { id: "overview", label: "Overview", icon: CircleGauge },
  { id: "rules", label: "Rules", icon: ScrollText },
  { id: "context", label: "Game Context", icon: Braces },
  { id: "events", label: "Events", icon: History },
  { id: "capture", label: "Capture", icon: DatabaseZap },
  { id: "replay", label: "Replay", icon: CirclePlay },
  { id: "mods", label: "Mods", icon: Bot },
  { id: "ai", label: "Coach", icon: BrainCircuit },
  { id: "settings", label: "Settings", icon: Settings },
] as const;

export type TabId = (typeof tabs)[number]["id"];

export function Nav({
  active,
  onChange,
}: {
  active: TabId;
  onChange(value: TabId): void;
}) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">B</span>
        <div>
          <strong>BGA AI Coach</strong>
          <span>DevTools</span>
        </div>
      </div>
      <nav aria-label="DevTools sections">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={active === id ? "active" : ""}
            aria-current={active === id ? "page" : undefined}
            onClick={() => onChange(id)}
          >
            <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="sidebar-boundary">
        <span>Local only</span>
        <small>127.0.0.1:43127</small>
      </div>
    </aside>
  );
}
