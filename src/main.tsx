import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/shell.css";
import "./styles/closet.css";
import "./styles/brand.css";
import "./styles/controls.css";
import "./styles/studio.css";
import App from "./App";
import { Wordmark } from "./components/Wordmark";
import { openSiteCloset, type ClosetView } from "./db/siteCloset";

// Phones: when the keyboard opens, full-screen steps shrink to the visible area instead of sliding under it.
const vv = window.visualViewport;
if (vv) {
  const fit = () => {
    document.documentElement.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    // iPhone slides the whole page up when the keyboard opens; a fixed step would slide off with it and the page
    // behind would show. Pin the step to the top of what is actually visible instead.
    document.documentElement.style.setProperty("--vvt", `${Math.round(vv.offsetTop)}px`);
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
  fit();
}

const root = createRoot(document.getElementById("root")!);
function show(view: ClosetView) {
  root.render(<StrictMode><App key={view.generation} hasCloset={view.hasCloset} /></StrictMode>);
}
function status(message?: string) {
  root.render(<main className="welcome"><div className="welcome-hero"><Wordmark size={84} />
    <p className={message ? "meta" : "sr-only"} role="status">{message || "Opening your closet"}</p></div></main>);
}
if (import.meta.env.MODE === "sites") {
  status();
  async function open() {
    try { await openSiteCloset(show, status); }
    catch {
      status("Open Wearly while signed in and connected to load your closet.");
      const timer = window.setTimeout(retry, 15_000);
      function retry() {
        clearTimeout(timer);
        window.removeEventListener("online", retry);
        void open();
      }
      window.addEventListener("online", retry, { once: true });
    }
  }
  void open();
} else show({ hasCloset: false, generation: 0 });
