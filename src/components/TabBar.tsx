export type Tab = "closet" | "studio" | "lookbook";

const TABS: { id: Tab; label: string }[] = [
  { id: "closet", label: "Closet" },
  { id: "studio", label: "Studio" },
  { id: "lookbook", label: "Lookbook" },
];

/**
 * The three places. Each icon has a closed shape (`tab-fill`) that fills with blush when its tab is the
 * current one. The hanger is the app's original compact one; the twinkle and book are pen-drawn.
 */
function TabIcon({ id }: { id: Tab }) {
  if (id === "closet") {
    return (
      <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
        <path className="tab-fill" d="M12 8.5l8.2 6.1c.9.7.4 2.1-.7 2.1H4.5c-1.1 0-1.6-1.4-.7-2.1L12 8.5Z" />
        <path d="M12 8.5V7.2a2 2 0 1 0-2-2" />
      </svg>
    );
  }
  if (id === "studio") {
    return (
      <svg width="19" height="22" viewBox="-8 -10.5 21.5 25.5" aria-hidden="true">
        <path
          className="tab-fill"
          d="M0.2 -9 C1 -3.6 2.6 -1.4 7 0.2 C2.8 1.2 1.2 3.4 -0.1 9.5 C-1 3.6 -2.6 1.6 -6.5 0 C-2.4 -1.2 -1 -3.4 0.2 -9 Z M8.5 4.8 C9 7.4 9.8 8.4 11.9 9.1 C9.8 9.6 9 10.6 8.5 13.4 C8 10.6 7.3 9.7 5.3 9 C7.3 8.4 8 7.4 8.5 4.8 Z"
        />
      </svg>
    );
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path className="tab-fill" d="M12 6.9 C9.7 5.3 6.7 4.9 3.7 5.3 C3.4 9.4 3.5 13.6 3.8 17.7 C6.8 17.3 9.8 17.8 12 19.3 Z" />
      <path className="tab-fill" d="M12 6.9 C14.3 5.2 17.3 4.9 20.3 5.4 C20.6 9.4 20.5 13.6 20.2 17.6 C17.2 17.3 14.2 17.8 12 19.3 Z" />
    </svg>
  );
}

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
              <TabIcon id={t.id} />
            </span>
            <span className="tab-label" data-label={t.label}>
              {t.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
