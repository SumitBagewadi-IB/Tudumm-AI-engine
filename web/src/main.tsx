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
import "./styles/plans.css";
import "./styles/demo.css";
import "./styles/mood.css";
import "./styles/strikes.css";
import "./styles/phone.css";
import "./styles/ticker.css";
import "./styles/portfolio.css";
import "./styles/trading.css";
import { App } from "./App";
import { onConfig } from "./api/config";
import { startPhone } from "./api/phone";
import { clearReloads, CrashGuard } from "./components/CrashGuard";

// This tab is older than the last release, so a page's code is gone. The failed import reaches
// CrashGuard, which reloads. (Swallowing the event here would hand React an empty page instead.)
window.setTimeout(clearReloads, 20_000);

// A tapped notification opens its page in the tab that is already there.
startPhone(onConfig, (path) => {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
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
