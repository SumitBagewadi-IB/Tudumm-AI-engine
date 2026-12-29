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
import "./styles/mood.css";
import "./styles/portfolio.css";
import { App } from "./App";
import { clearReloads, CrashGuard } from "./components/CrashGuard";

// This tab is older than the last release, so a page's code is gone. The failed import reaches
// CrashGuard, which reloads. (Swallowing the event here would hand React an empty page instead.)
window.setTimeout(clearReloads, 20_000);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <CrashGuard>
        <App />
      </CrashGuard>
    </BrowserRouter>
  </StrictMode>,
);
