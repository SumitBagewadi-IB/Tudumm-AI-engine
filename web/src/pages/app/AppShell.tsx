import { lazy, Suspense, useEffect, useState } from "react";
import { Ticker } from "../../components/Ticker";
import { PushOffer } from "../../components/Phone";
import { Guide } from "../../components/ask/Guide";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Activity, ArrowUpRight, Calculator, LayoutGrid, GraduationCap, NotebookPen, Radar, Search, Sparkles, Star, UserRound, UsersRound, Wallet } from "lucide-react";
import { LogoMark, Wordmark } from "../../components/Logo";
import { SessionChip, Toaster } from "../../components/ui";
import { DataBanner, Disclaimer, EngineTag, LegalLinks, OfflineBanner } from "../../components/badges";
import { AnnouncementBar, AuthControl, SignOutDialog } from "../../components/AccountChrome";
import { SharedBanner, ShareSheet } from "../../components/share";
import { PlanChip, PlanIntent, UpgradeDialog } from "../../components/plans";
import { useSession } from "../../api/session";
import { PERSONA_BY_ID, useProfile, useStore, watchlistStore } from "../../engine/profile";
import { getInstrument, useDataset } from "../../engine/universe";
import { useTick } from "../../engine/live";
import { fmtPrice, fmtSignedPct, arrow, upDown } from "../../engine/format";

// Search and setup aren't needed to show the first page. Search loads once the page has settled, so it opens at once.
const loadSearch = () => import("../../components/CommandPalette");
const CommandPalette = lazy(() => loadSearch().then((m) => ({ default: m.CommandPalette })));
const Onboarding = lazy(() => import("../../components/Onboarding").then((m) => ({ default: m.Onboarding })));

const NAV: { to: string; label: string; short?: string; icon: typeof Activity; end: boolean }[] = [
  { to: "/app", label: "Momentum", icon: Activity, end: true },
  { to: "/app/portfolio", label: "Portfolio", short: "Mine", icon: Wallet, end: false },
  { to: "/app/practice", label: "Practice", icon: GraduationCap, end: false },
  { to: "/app/size", label: "Position size", icon: Calculator, end: false },
  { to: "/app/journal", label: "Journal", icon: NotebookPen, end: false },
  { to: "/app/opportunities", label: "Opportunities", short: "Scan", icon: Radar, end: false },
  { to: "/app/analysts", label: "Analysts", icon: UsersRound, end: false },
  { to: "/app/segments", label: "Segments", icon: LayoutGrid, end: false },
  { to: "/app/profile", label: "Profile", icon: UserRound, end: false },
];

export function AppShell() {
  const profile = useProfile();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [searched, setSearched] = useState(false);
  if (cmdOpen && !searched) setSearched(true);
  useEffect(() => {
    const t = window.setTimeout(() => void loadSearch().catch(() => undefined), 3_000);
    return () => window.clearTimeout(t);
  }, []);
  const location = useLocation();
  const navigate = useNavigate();
  const fromPersona = (location.state as { fromPersona?: boolean } | null)?.fromPersona === true;
  const session = useSession();
  const consentDue = session.status === "signed_in" && (session.me?.pendingConsents?.some((c) => c.kind !== "marketing") ?? false);
  const onLink = location.pathname.startsWith("/app/link");
  // Visitors see the calls first; setup opens when they ask for it, or once they have an account.
  const [setup, setSetup] = useState(false);
  const signedIn = session.status === "signed_in";
  // Someone who won't accept the terms can still reach their data, delete the account or ask for help.
  const wayOut = profile.onboarded && !setup && /^\/app\/(account|support)\b/.test(location.pathname);
  const showOnboarding = !onLink && !wayOut && (setup || consentDue || (!profile.onboarded && (signedIn || fromPersona)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <div className="shell">
      <aside className="side" aria-label="Main navigation">
        <Link to="/" className="side__brand" aria-label="Tudumm home">
          <span className="side__word">
            <Wordmark height={26} />
          </span>
          <span className="side__mark">
            <LogoMark size={26} />
          </span>
        </Link>
        <nav className="side__nav">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className="side__item" title={n.label}>
              <n.icon size={17} aria-hidden="true" />
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <Watchlist />
        <div className="side__foot">
          <NavLink to="/app/plans" className="side__item side__item--quiet" title="Plans">
            <Sparkles size={16} aria-hidden="true" />
            <span>Plans</span>
          </NavLink>
          {!signedIn && (
            <Link to="/" className="side__item side__item--quiet" title="Back to tudumm.in">
              <ArrowUpRight size={16} aria-hidden="true" />
              <span>Back to site</span>
            </Link>
          )}
          <p className="side__ver mono">beta</p>
        </div>
      </aside>

      <div className="shell__main">
        <header className="top">
          <Link to="/" className="top__mark" aria-label="Tudumm home">
            <LogoMark size={24} />
          </Link>
          <button type="button" className="top__search" onClick={() => setCmdOpen(true)} aria-label="Search the market">
            <Search size={15} aria-hidden="true" />
            <span className="top__search-text">Search shares, indices, commodities…</span>
            <kbd className="kbd">{isMac ? "⌘K" : "Ctrl K"}</kbd>
          </button>
          <div className="top__clocks" aria-label="Market session">
            <SessionChip />
          </div>
          <Ticker />
          <div className="top__right">
            <EngineTag className="top__engine" />
            <button type="button" className="persona-chip" onClick={() => navigate("/app/profile")} title="Edit your profile">
              <span className="persona-chip__dot" aria-hidden="true" />
              {PERSONA_BY_ID[profile.persona].short}
            </button>
            <PlanChip />
            <AuthControl />
          </div>
        </header>
        <div className="banners">
          <AnnouncementBar />
          <OfflineBanner />
          <DataBanner />
        </div>

        <main className="page" id="main">
          <SharedBanner />
          <Outlet context={{ openSearch: () => setCmdOpen(true), openSetup: () => setSetup(true) }} />
        </main>

        <footer className="app-foot">
          <p className="disclaimer disclaimer--key">Tudumm is in beta. It shows data and analysis, not investment advice. Trading involves risk of loss.</p>
          <Disclaimer />
          <nav className="app-foot__links" aria-label="Legal and help">
            <Link to="/app/plans">Plans</Link>
            <LegalLinks />
          </nav>
          <p className="disclaimer">
            Probability, not promise.
          </p>
        </footer>
      </div>

      <nav className="tabbar" aria-label="Main navigation">
        {NAV.filter((n) => !["/app/profile", "/app/practice", "/app/size", "/app/journal"].includes(n.to)).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="tabbar__item">
            <n.icon size={19} aria-hidden="true" />
            <span>{n.short ?? n.label}</span>
          </NavLink>
        ))}
      </nav>

      {searched && (
        <Suspense fallback={null}>
          <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
        </Suspense>
      )}
      {showOnboarding && <Suspense fallback={null}><Onboarding initialStep={!setup && profile.onboarded && consentDue ? 2 : fromPersona ? 1 : 0} onDone={() => setSetup(false)} /></Suspense>}
      {!showOnboarding && <Guide />}
      <PlanIntent />
      <UpgradeDialog />
      <SignOutDialog />
      <ShareSheet />
      <PushOffer />
      <Toaster />
    </div>
  );
}

function Watchlist() {
  const list = useStore(watchlistStore);
  useDataset();
  return (
    <section className="side__watch" aria-label="Watchlist">
      <p className="side__label eyebrow">
        <Star size={12} aria-hidden="true" /> <span>Watchlist</span>
      </p>
      {list.length === 0 ? (
        <p className="side__hint">Star an instrument on its page to pin it here.</p>
      ) : (
        <ul>
          {list.map((sym) => (
            <WatchItem key={sym} symbol={sym} />
          ))}
        </ul>
      )}
    </section>
  );
}

function WatchItem({ symbol }: { symbol: string }) {
  const inst = getInstrument(symbol);
  const t = useTick(symbol);
  if (!inst) return null;
  const chg = ((t.price - inst.prevClose) / inst.prevClose) * 100;
  return (
    <li>
      <NavLink to={`/app/i/${symbol}`} className="witem" title={`${inst.name} · ${fmtPrice(inst, t.price)}`}>
        <span className="witem__sym mono">{symbol}</span>
        <span className="witem__px mono">{fmtPrice(inst, t.price, { currency: false })}</span>
        <span className={`witem__chg mono ${upDown(chg)}`}>
          {arrow(chg)} {fmtSignedPct(chg)}
        </span>
      </NavLink>
    </li>
  );
}
