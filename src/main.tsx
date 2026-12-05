import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/shell.css";
import "./styles/closet.css";
import "./styles/brand.css";
import "./styles/controls.css";
import "./styles/studio.css";
import App from "./App";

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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
