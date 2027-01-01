import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppShell } from "./pages/app/AppShell";
import { Momentum } from "./pages/app/Momentum";
import { NotFound } from "./pages/NotFound";
import { DataProvider } from "./components/DataProvider";
import { SignInSheet } from "./components/SignInSheet";
import { track, trackVisit } from "./api/events";
import { useSession } from "./api/session";

const Landing = lazy(() => import("./pages/Landing"));
const DemoChart = lazy(() => import("./pages/DemoChart"));
const Instrument = lazy(() => import("./pages/app/Instrument"));
const Opportunities = lazy(() => import("./pages/app/Opportunities"));
const Analysts = lazy(() => import("./pages/app/Analysts"));
const Segments = lazy(() => import("./pages/app/Segments"));
const Portfolio = lazy(() => import("./pages/app/Portfolio"));
const Size = lazy(() => import("./pages/app/Size"));
const Charges = lazy(() => import("./pages/app/Charges"));
const Compare = lazy(() => import("./pages/app/Compare"));
const Receipt = lazy(() => import("./pages/app/Receipt"));
const Journal = lazy(() => import("./pages/app/Journal"));
const Practice = lazy(() => import("./pages/app/Practice"));
const Tax = lazy(() => import("./pages/app/Tax"));
const Plans = lazy(() => import("./pages/app/Plans"));
const Profile = lazy(() => import("./pages/app/Profile"));
const Account = lazy(() => import("./pages/app/Account"));
const Support = lazy(() => import("./pages/app/Support"));
const LinkDevice = lazy(() => import("./pages/app/Link"));
const Nightly = lazy(() => import("./pages/Nightly"));
const Legal = lazy(() => import("./pages/legal/Legal"));

/** page_view on every route change (admin and analyst routes are never tracked). */
function RouteTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!/^\/(admin|analyst)(\/|$)/.test(pathname)) {
      trackVisit();
      track("page_view");
    }
  }, [pathname]);
  return null;
}
// Operator console: separate lazy chunk (JS + CSS), never in the main bundle.
const AdminApp = lazy(() => import("./admin"));
const AnalystApp = lazy(() => import("./analyst"));

/** The landing page is for visitors: right after signing in, or on a later visit, a signed-in person goes to the app. */
function Home() {
  return useSession().status === "signed_in" ? <Navigate to="/app" replace /> : <Landing />;
}

function Loading() {
  return (
    <div className="loading" role="status" aria-live="polite">
      <span className="loading__beat" />
      <span className="loading__beat" />
      <span className="visually-hidden">Loading</span>
    </div>
  );
}

export function App() {
  return (
    <Suspense fallback={<Loading />}>
      <RouteTracker />
      <SignInSheet />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/demo" element={<DemoChart />} />
        <Route path="/nightly" element={<Nightly />} />
        <Route path="/terms" element={<Legal doc="terms" />} />
        <Route path="/privacy" element={<Legal doc="privacy" />} />
        <Route path="/risk" element={<Legal doc="risk" />} />
        <Route
          path="/app"
          element={
            <DataProvider>
              <AppShell />
            </DataProvider>
          }
        >
          <Route index element={<Momentum />} />
          <Route path="i/:symbol" element={<Instrument />} />
          <Route path="opportunities" element={<Opportunities />} />
          <Route path="analysts" element={<Analysts />} />
          <Route path="segments" element={<Segments />} />
          <Route path="markets" element={<Navigate to="/app/segments" replace />} />
          <Route path="trade" element={<Navigate to="/app" replace />} />
          <Route path="invest" element={<Navigate to="/app/opportunities" replace />} />
          <Route path="portfolio" element={<Portfolio />} />
          <Route path="size" element={<Size />} />
          <Route path="charges" element={<Charges />} />
          <Route path="tax" element={<Tax />} />
          <Route path="compare" element={<Compare />} />
          <Route path="receipt/:id" element={<Receipt />} />
          <Route path="journal" element={<Journal />} />
          <Route path="practice" element={<Practice />} />
          <Route path="proof" element={<Navigate to="/app" replace />} />
          <Route path="plans" element={<Plans />} />
          <Route path="profile" element={<Profile />} />
          <Route path="account" element={<Account />} />
          <Route path="support" element={<Support />} />
          <Route path="link" element={<LinkDevice />} />
          <Route path="*" element={<NotFound inApp />} />
        </Route>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="/analyst" element={<AnalystApp />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
