export type Tab = "closet" | "studio" | "lookbook";

const TABS: { id: Tab; label: string }[] = [
  { id: "closet", label: "Closet" },
  { id: "studio", label: "Studio" },
  { id: "lookbook", label: "Lookbook" },
];

/**
 * The three places, drawn in the same pen as the rail and the twinkles. Each has a closed shape
 * (`tab-fill`) that fills with blush when its tab is the current one.
 */
function TabIcon({ id }: { id: Tab }) {
  if (id === "closet") {
    return (
      <svg width="27" height="18" viewBox="6 4 108 64" aria-hidden="true">
        <path
          className="tab-fill"
          d="M60 27 C48 36 30 46 13 55.5 C8.5 58 10 64.5 15.5 64.5 H104.5 C110 64.5 111.5 58 107 55.5 C90 46 72 36 60 27 Z"
        />
        <path d="M54.5 15.5 C54.5 10.5 57.5 8 60.5 8 C64.2 8 66.5 11 65.8 14.3 C65.2 17.5 60 18.6 60 23 V27" />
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
            <span className="tab-label">{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
