import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles/tokens.css";
import "./styles/global.css";
import "./styles/components.css";
import "./styles/app.css";
import "./styles/instrument.css";
import "./styles/landing.css";
import "./styles/pages.css";
import "./styles/live.css";
import "./styles/shell.css";
import "./styles/account.css";
import "./styles/ledger-live.css";
import "./styles/rooms.css";
import "./styles/plans.css";
import "./styles/demo.css";
import { App } from "./App";
import { CrashGuard } from "./components/CrashGuard";

// This tab is older than the last deploy, so a page's code is gone: reload once to get the new version.
window.addEventListener("vite:preloadError", (e) => {
  const last = Number(sessionStorage.getItem("tudumm.reload") ?? 0);
  if (Date.now() - last < 30_000) return;
  sessionStorage.setItem("tudumm.reload", String(Date.now()));
  e.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <CrashGuard>
        <App />
      </CrashGuard>
    </BrowserRouter>
  </StrictMode>,
);
