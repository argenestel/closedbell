import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";

// After a deploy, a tab opened earlier asks for code chunks that no longer exist. Reload once to get the new build.
window.addEventListener("vite:preloadError", (e) => {
  const last = Number(sessionStorage.getItem("cb-reloaded") ?? 0);
  if (Date.now() - last < 30_000) return;
  e.preventDefault();
  sessionStorage.setItem("cb-reloaded", String(Date.now()));
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
