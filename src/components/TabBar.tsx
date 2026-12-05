import { Icon, type IconName } from "./Icon";

export type Tab = "closet" | "studio" | "lookbook";

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: "closet", label: "Closet", icon: "hanger" },
  { id: "studio", label: "Studio", icon: "spark" },
  { id: "lookbook", label: "Lookbook", icon: "book" },
];

export function TabBar({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((t) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            className={`tab${selected ? " tab-active" : ""}`}
            aria-current={selected ? "page" : undefined}
            onClick={() => onChange(t.id)}
          >
            <span className="tab-pill">
              <Icon name={t.icon} size={21} />
            </span>
            <span className="tab-label">{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
