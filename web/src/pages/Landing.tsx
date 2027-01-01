import { sideWord } from "../engine/words";
import { InvitedNote } from "../components/Invite";
import { Guide } from "../components/ask/Guide";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Copy, Menu, Puzzle, X } from "lucide-react";
import { LogoMark, Wordmark } from "../components/Logo";
import { SignalCard } from "../components/SignalCard";
import { MoodIcon, MoodTag } from "../components/Mood";
import { DirectionPill } from "../components/signal";
import { SessionChip, Toaster, toast } from "../components/ui";
import { usePageTitle, useReducedMotion } from "../components/hooks";
import { DataProvider, useData } from "../components/DataProvider";
import { EngineTag, FreshnessBadge, LegalLinks, LiveUnavailable } from "../components/badges";
import { instruments, sitOutInstruments, tradeInstruments, useDataset, LAYER_ORDER, LAYER_LABEL } from "../engine/universe";
import type { Instrument } from "../engine/types";
import { isTrade } from "../engine/types";
import { useTick, useStatuses } from "../engine/live";
import { openSignIn, useSession } from "../api/session";
import { useCaps } from "../api/config";
import { NightlyCard, useNightlyOpen } from "../components/nightly";
import { PlanCards } from "../components/plans";
import { track } from "../api/events";
import { marketApi, type CandlesRes } from "../api/market";
import { useApi } from "../api/useApi";
import { fmtPrice, fmtSignedPct, MINUS, arrow, upDown } from "../engine/format";
import { NSE_HOURS } from "../engine/sessions";
import { PERSONAS, updateProfile, type Persona } from "../engine/profile";
import { LAYER_QUESTION, layerTone } from "../engine/evidence";

/*
 * Every number on this page comes from the live API: the universe (via DataProvider), the live
 * ledger and real candles. There is no demo or simulated data; when the API can't answer, the
 * sections say so instead of showing made-up numbers.
 */
const BETA_DISCLAIMER = "Tudumm is in beta. It shows data and analysis, not investment advice. Trading involves risk of loss.";
/** Fewer closed calls than this are too few to judge. */

/** Open calls by confidence (up to 3); when nothing is open, real sit-outs that have a price. */
function useShowcase(): { picks: Instrument[]; trades: boolean } {
  const ds = useDataset();
  return useMemo(() => {
    const trades = [...tradeInstruments].sort((a, b) => (isTrade(b.signal) ? b.signal.confidence : 0) - (isTrade(a.signal) ? a.signal.confidence : 0));
    if (trades.length) return { picks: trades.slice(0, 3), trades: true };
    return { picks: sitOutInstruments.slice(0, 3), trades: false };
    // ds: recompute when a live poll swaps the universe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ds]);
}

export default function Landing() {
  usePageTitle("/");
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0);
      return;
    }
    const t = window.setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" }), 60);
    return () => window.clearTimeout(t);
  }, [hash]);
  return (
    <DataProvider>
      <div className="landing">
        <LandingNav />
        <main>
          <Hero />
          <Ticker />
          <FiveLayers />
          <Anatomy />
          <SitOuts />
          <MarketsCovered />
          <Personas />
          <ExtensionSection />
          <NightlySection />
          <Pricing />
        </main>
        <LandingFooter />
        <Guide />
        <Toaster />
      </div>
    </DataProvider>
  );
}

/* ---------------- nav ---------------- */
function LandingNav() {
  const [open, setOpen] = useState(false);
  const links = [
    ["#layers", "Product"],
    ["#extension", "Extension"],
    ["#pricing", "Pricing"],
  ];
  return (
    <header className="lnav">
      <div className="lnav__in">
        <Link to="/" className="lnav__brand" aria-label="Tudumm home">
          <Wordmark height={28} />
        </Link>
        <nav className={`lnav__links ${open ? "is-open" : ""}`} aria-label="Primary">
          {links.map(([href, label]) => (
            <a key={href} href={href} onClick={() => setOpen(false)}>
              {label}
            </a>
          ))}
          <AuthLink mobile onNavigate={() => setOpen(false)} />
          <Link to="/app" className="btn btn--primary lnav__cta-m">
            Open Tudumm
          </Link>
          <Link to="/demo" className="btn btn--outline lnav__cta-m">
            Preview simulated chart
          </Link>
        </nav>
        <div className="lnav__right">
          <AuthLink />
          <Link to="/demo" className="btn btn--outline lnav__cta">
            Preview demo
          </Link>
          <Link to="/app" className="btn btn--primary lnav__cta">
            Open Tudumm <ArrowRight size={15} aria-hidden="true" />
          </Link>
          <button type="button" className="btn btn--icon lnav__menu" aria-expanded={open} aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen((o) => !o)}>
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>
    </header>
  );
}

/** Sign in (signed out, when any sign-in method is configured) or the account link (signed in). */
function AuthLink({ mobile = false, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  const session = useSession();
  const caps = useCaps();
  const canSignIn = caps.emailDelivery || caps.devCodes || caps.googleSignIn;
  if (session.status === "signed_in" && session.me) {
    const email = session.me.user.email ?? "";
    const initial = (session.me.user.displayName || email || "?").trim().charAt(0).toUpperCase();
    return (
      <Link to="/app/account" className={`lnav__acct ${mobile ? "lnav__auth-m" : "lnav__auth"}`} onClick={onNavigate} title={email ? `Signed in as ${email}` : "Your account"}>
        <span className="lnav__avatar mono" aria-hidden="true">
          {initial}
        </span>
        Account
      </Link>
    );
  }
  if (session.status !== "signed_out" || !canSignIn) return null;
  return (
    <button
      type="button"
      className={`btn btn--ghost ${mobile ? "lnav__auth-m" : "lnav__auth"}`}
      onClick={() => {
        onNavigate?.();
        openSignIn();
      }}
    >
      Sign in
    </button>
  );
}

/* ---------------- hero ---------------- */
function Hero() {
  const data = useData();
  const { picks, trades } = useShowcase();
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (paused || picks.length < 2) return;
    const t = window.setInterval(() => setIdx((i) => (i + 1) % picks.length), reduced ? 9000 : 6000);
    return () => window.clearInterval(t);
  }, [paused, reduced, picks.length]);
  const inst = picks.length ? picks[idx % picks.length] : null;
  return (
    <section className="hero">
      <div className="hero__bg" aria-hidden="true" />
      <div className="hero__in">
        <div className="hero__copy">
          <p className="eyebrow hero__eyebrow">
            <span className="hero__dot" aria-hidden="true" /> Market data, read for you · India
          </p>
          <div className="hero__faces" aria-hidden="true">
            <MoodIcon side="bull" size={44} />
            <MoodIcon side="neutral" size={44} />
            <MoodIcon side="bear" size={44} />
          </div>
          <h1 className="hero__title serif">
            Bull or bear?
            <br />
            <em>See what the data says.</em>
          </h1>
          <p className="hero__sub">
            Tudumm checks the trend, volume, futures and options, company value and the wider market, then shows you one clear reading with the
            reasons. You decide.
          </p>
          <InvitedNote />
          <div className="hero__ctas">
            <Link to="/app" className="btn btn--primary btn--lg">
              Open Tudumm <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link to="/demo" className="btn btn--lg btn--outline">
              Preview simulated chart
            </Link>
            <a href="#extension" className="btn btn--lg btn--outline">
              <Puzzle size={16} aria-hidden="true" /> Add to Chrome
            </a>
          </div>
          <p className="hero__fine">Probability, not promise.</p>
        </div>
        <div className="hero__stage" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
          <div className="hero__spot" aria-hidden="true" />
          {data.phase !== "ready" || !inst ? (
            <LiveUnavailable compact />
          ) : (
            <>
              {picks.length > 1 && (
                <div className="hero__tabs" role="tablist" aria-label="Live consideration shown">
                  {picks.map((p, i) => (
                    <button key={p.symbol} type="button" role="tab" aria-selected={p.symbol === inst.symbol} className="hero__tab mono" onClick={() => setIdx(i)}>
                      {p.symbol}
                      <i className={p.symbol === inst.symbol && !paused && !reduced ? "is-run" : ""} key={`${p.symbol}-${idx}`} />
                    </button>
                  ))}
                </div>
              )}
              <SignalCard key={inst.symbol} inst={inst} revealDelay={60} variant="hero" />
              <p className="hero__caption mono">
                {trades ? "Live consideration" : "No consideration is open right now"}
                {picks.length > 1 ? ` · ${paused ? "paused" : "cycling"} · hover to hold` : ""}
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/* ---------------- ticker ---------------- */
function Ticker() {
  useDataset();
  const items = instruments;
  if (!items.length) return null;
  // The track slides by half its width, so each half must be wider than the screen.
  const sets = 2 * Math.ceil(16 / items.length);
  return (
    <div className="ticker" aria-label="Live prices">
      <span className="ticker__lab mono" aria-hidden="true">
        LIVE
      </span>
      <div className="ticker__track">
        {Array.from({ length: sets }, (_, k) => (
          <div className="ticker__set" key={k} aria-hidden={k > 0}>
            {items.map((i) => (
              <TickerItem key={`${k}-${i.symbol}`} inst={i} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
function TickerItem({ inst }: { inst: Instrument }) {
  const t = useTick(inst.symbol);
  const chg = inst.prevClose ? ((t.price - inst.prevClose) / inst.prevClose) * 100 : 0;
  return (
    <Link to={`/app/i/${inst.symbol}`} className="ticker__item mono" tabIndex={-1}>
      <b>{inst.symbol}</b>
      <span>{fmtPrice(inst, t.price, { currency: false })}</span>
      <span className={upDown(chg)}>
        {arrow(chg)} {fmtSignedPct(chg)}
      </span>
      <FreshnessBadge inst={inst} compact />
    </Link>
  );
}

/* ---------------- five layers ---------------- */
function FiveLayers() {
  const data = useData();
  const { picks } = useShowcase();
  const rel = picks[0] ?? null;
  return (
    <section className="lsec" id="layers">
      <div className="lsec__in">
        <header className="lsec__head">
          <p className="eyebrow">01 · The engine</p>
          <h2 className="lsec__title serif">
            Five checks. <em>One clear reading.</em>
          </h2>
          <p className="lsec__lede">
            Most tools show you one piece of data and leave the rest to you. Tudumm reads five together and shows which way each one points.
            {rel ? ` Shown live on ${rel.name}.` : ""}
          </p>
        </header>
        {!rel ? (
          data.phase === "ready" ? null : <LiveUnavailable compact />
        ) : (
          <>
            <ol className="layers">
              {LAYER_ORDER.map((l, i) => {
                const v = rel.signal.layers[l];
                const tone = layerTone(v);
                const detail = rel.signal.layerDetail?.[l] ?? rel.signal.layerNotes?.[l] ?? (v === null ? "No data for this layer on this instrument yet." : null);
                return (
                  <li key={l} className="layer">
                    <span className="layer__n mono">0{i + 1}</span>
                    <h3 className="layer__name">{LAYER_LABEL[l]}</h3>
                    <p className="layer__q serif">{LAYER_QUESTION[l]}</p>
                    <div className="layer__viz">{detail && <p className="t2">{detail}</p>}</div>
                    <p className="layer__score mono">
                      {rel.symbol} <b>{v === null ? "N/A" : `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v)}`}</b> <span>{tone.label.toLowerCase()}</span>
                    </p>
                  </li>
                );
              })}
            </ol>
            <div className="verdict-row">
              <span className="eyebrow">Reading</span>
              <span className="mono verdict-row__sym">{rel.symbol}</span>
              {isTrade(rel.signal) ? (
                <>
                  <DirectionPill direction={rel.signal.direction} size="lg" />
                  <span className="mono verdict-row__conf">{Math.round(rel.signal.confidence * 100)}%</span>
                </>
              ) : (
                <MoodTag s={rel.signal} />
              )}
              <span className="t2 verdict-row__why serif">{rel.signal.thesis}</span>
              <Link to={`/app/i/${rel.symbol}`} className="btn verdict-row__cta">
                See the full consideration <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/* ---------------- anatomy ---------------- */
const CALLOUTS: { key: string; anchor: string; side: "l" | "r"; title: string; text: string }[] = [
  { key: "direction", anchor: "direction", side: "l", title: "Direction, in words", text: "▲ Pick means buy, ▼ Drop means sell. Never colour alone." },
  { key: "confluence", anchor: "confluence", side: "l", title: "Confluence", text: "The ring shows how many of five layers agree. Dotted = not applicable." },
  { key: "stop", anchor: "stop", side: "l", title: "Safe (stop-loss) · −1R", text: "Where the idea is wrong, stated before where it pays." },
  { key: "entry", anchor: "lv-entry", side: "l", title: "Entry zone", text: "A band, not a tick. Pending until price trades inside it." },
  { key: "confidence", anchor: "confidence", side: "r", title: "Confidence", text: "A 0–100 score for comparing considerations. It isn't the chance of a profit." },
  { key: "why", anchor: "why", side: "r", title: "The why", text: "Bull, neutral or bear, with the reason in one plain line." },
  { key: "targets", anchor: "t2", side: "r", title: "Targets · T1 / T2", text: "In R multiples. At T1 the Safe price moves to breakeven." },
  { key: "invalidation", anchor: "invalidation", side: "r", title: "Invalidated if", text: "The condition that cancels the consideration, even before the Safe price." },
];

function Anatomy() {
  const { picks, trades } = useShowcase();
  const inst = picks[0] ?? null;
  const wrap = useRef<HTMLDivElement>(null);
  const cardBox = useRef<HTMLDivElement>(null);
  const calloutRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [geo, setGeo] = useState<{
    w: number;
    h: number;
    /** Where the card starts inside the section. */
    dx: number;
    dy: number;
    pts: Record<string, { ax: number; ay: number; top: number; cx: number }>;
  } | null>(null);

  const measure = useCallback(() => {
    const root = wrap.current;
    const card = cardBox.current;
    if (!root || !card) return;
    const rb = root.getBoundingClientRect();
    const cb = card.getBoundingClientRect();
    const desktop = window.innerWidth >= 1100;
    const pts: Record<string, { ax: number; ay: number; top: number; cx: number }> = {};
    for (const side of ["l", "r"] as const) {
      const list = CALLOUTS.filter((c) => c.side === side)
        .map((c) => {
          const el = card.querySelector<HTMLElement>(`[data-anchor="${c.anchor}"]`);
          const b = el?.getBoundingClientRect();
          if (!b) return null;
          const narrow = b.width < 12;
          const ax = narrow ? b.left + b.width / 2 - rb.left : side === "l" ? b.left - rb.left : b.right - rb.left;
          const ay = b.top + Math.min(b.height / 2, 14) - rb.top;
          return { c, ax, ay };
        })
        .filter(Boolean) as { c: (typeof CALLOUTS)[number]; ax: number; ay: number }[];
      list.sort((a, b) => a.ay - b.ay);
      let floor = 0;
      for (const it of list) {
        const h = calloutRefs.current[it.c.key]?.offsetHeight ?? 60;
        const top = Math.max(it.ay - 18, floor);
        floor = top + h + 14;
        const cx = side === "l" ? cb.left - rb.left - 28 : cb.right - rb.left + 28;
        pts[it.c.key] = { ax: it.ax, ay: it.ay, top: desktop ? top : 0, cx };
      }
    }
    setGeo({ w: rb.width, h: rb.height, dx: cb.left - rb.left, dy: cb.top - rb.top, pts });
  }, []);
  const sym = inst?.symbol;

  useLayoutEffect(() => {
    const root = wrap.current;
    if (!root) return;
    // Measuring lays out the whole page, so it waits until this section is close, and runs once per frame at most.
    let near = false;
    let frame = 0;
    const soon = () => {
      if (near && !frame) frame = requestAnimationFrame(() => ((frame = 0), measure()));
    };
    const io = new IntersectionObserver((es) => ((near = !!es.at(-1)?.isIntersecting), soon()), { rootMargin: "900px" });
    const ro = new ResizeObserver(soon);
    io.observe(root);
    ro.observe(root);
    // A label or the card can change height without the section changing: a font arrives, a line wraps.
    if (cardBox.current) ro.observe(cardBox.current);
    for (const el of Object.values(calloutRefs.current)) if (el) ro.observe(el);
    document.fonts?.ready.then(soon).catch(() => undefined);
    return () => {
      io.disconnect();
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [measure, sym]);

  return (
    <section className="lsec lsec--anatomy" id="anatomy">
      <div className="lsec__in">
        <header className="lsec__head lsec__head--center">
          <p className="eyebrow">02 · Anatomy of a consideration</p>
          <h2 className="lsec__title serif">
            Everything you need to act. <em>Nothing you don’t.</em>
          </h2>
          {inst && !trades && <p className="lsec__lede">No consideration is open right now, so the card below shows an instrument without one; the numbered parts appear on every open consideration.</p>}
        </header>
        {inst && (
        <div className={`anat ${trades ? "" : "anat--list"}`} ref={wrap}>
          <div className="anat__col anat__col--l">
            {CALLOUTS.filter((c) => c.side === "l").map((c) => (
              <Callout key={c.key} c={c} n={CALLOUTS.indexOf(c) + 1} top={geo?.pts[c.key]?.top} gone={!!geo && !geo.pts[c.key]} refCb={(el) => (calloutRefs.current[c.key] = el)} />
            ))}
          </div>
          <div className="anat__card" ref={cardBox}>
            <SignalCard inst={inst} variant="anatomy" linkTo={`/app/i/${inst.symbol}`} />
            {geo &&
              CALLOUTS.map((c) => {
                const p = geo.pts[c.key];
                if (!p) return null;
                return (
                  <span key={c.key} className="anat__marker mono" style={{ left: p.ax - geo.dx, top: p.ay - geo.dy }} aria-hidden="true">
                    {CALLOUTS.indexOf(c) + 1}
                  </span>
                );
              })}
          </div>
          <div className="anat__col anat__col--r">
            {CALLOUTS.filter((c) => c.side === "r").map((c) => (
              <Callout key={c.key} c={c} n={CALLOUTS.indexOf(c) + 1} top={geo?.pts[c.key]?.top} gone={!!geo && !geo.pts[c.key]} refCb={(el) => (calloutRefs.current[c.key] = el)} />
            ))}
          </div>
          {geo && (
            <svg className="anat__lines" width={geo.w} height={geo.h} aria-hidden="true">
              {CALLOUTS.map((c) => {
                const p = geo.pts[c.key];
                if (!p) return null;
                const y0 = p.top + 18;
                const mid = c.side === "l" ? p.cx + 14 : p.cx - 14;
                return (
                  <g key={c.key}>
                    <polyline points={`${p.cx},${y0} ${mid},${y0} ${mid},${p.ay} ${p.ax},${p.ay}`} fill="none" stroke="rgba(245,184,65,0.55)" strokeWidth="1" />
                    <circle cx={p.ax} cy={p.ay} r="3" fill="#F5B841" />
                  </g>
                );
              })}
            </svg>
          )}
        </div>
        )}
      </div>
    </section>
  );
}

function Callout({
  c,
  n,
  top,
  gone,
  refCb,
}: {
  c: (typeof CALLOUTS)[number];
  n: number;
  top?: number;
  /** The card has no such part to point at. */
  gone?: boolean;
  refCb: (el: HTMLDivElement | null) => void;
}) {
  return (
    <div className="callout" ref={refCb} style={gone ? { display: "none" } : top !== undefined ? { top } : undefined}>
      <span className="callout__n mono">{String(n).padStart(2, "0")}</span>
      <p className="callout__t">{c.title}</p>
      <p className="callout__d">{c.text}</p>
    </div>
  );
}

/* ---------------- sit-outs ---------------- */
function SitOuts() {
  useDataset();
  const statuses = useStatuses();
  const n = Object.values(statuses).filter((s) => s === "sit_out").length;
  const shown = sitOutInstruments.slice(0, 4);
  return (
    <section className="lsec lsec--no" id="sit-out">
      <div className="lsec__in">
        <header className="lsec__head lsec__head--split">
          <div>
            <p className="eyebrow">03 · Restraint</p>
            <h2 className="lsec__title lsec__title--xl serif">
              We say <em>no.</em>
            </h2>
          </div>
          <div>
            <p className="lsec__lede">
              Most of the time the best trade is no trade. Tudumm tells you when to wait, and why.
            </p>
            {instruments.length > 0 && (
              <p className="mono t3 lsec__count">
                Right now: {n} of {instruments.length} instruments have no consideration.
                {sitOutInstruments.length > shown.length && (
                  <>
                    {" "}
                    <Link to="/app" className="u-link">
                      See them all
                    </Link>
                  </>
                )}
              </p>
            )}
          </div>
        </header>
        <div className="sit-grid">
          {shown.map((i, k) => (
            <SignalCard key={i.symbol} inst={i} revealDelay={k * 120} />
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- coverage ---------------- */
function MarketsCovered() {
  useDataset();
  const data = useData();
  return (
    <section className="lsec" id="markets">
      <div className="lsec__in">
        <header className="lsec__head lsec__head--split">
          <div>
            <p className="eyebrow">04 · Coverage</p>
            <h2 className="lsec__title serif">
              NIFTY, Bank Nifty <em>and large NSE stocks.</em>
            </h2>
          </div>
          <div>
            <p className="lsec__lede">Considerations on a short list, read closely. NSE trades {NSE_HOURS}. MCX commodity and NSE currency futures show prices only.</p>
            <SessionChip />
          </div>
        </header>
        {instruments.length === 0 ? (
          <LiveUnavailable compact />
        ) : (
          <ul className="covers">
            {instruments.map((i) => (
              <li key={i.symbol}>
                <Link to={`/app/i/${i.symbol}`} className="cover">
                  <b className="mono">{i.symbol}</b>
                  <span>{i.name}</span>
                </Link>
              </li>
            ))}
            {data.unavailable.map((u) => (
              <li key={u.symbol} className="cover cover--na">
                <b className="mono">{u.symbol}</b>
                <span>{u.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ---------------- personas ---------------- */
function Personas() {
  const navigate = useNavigate();
  const pick = (p: Persona) => {
    updateProfile({ persona: p });
    navigate("/app", { state: { fromPersona: true } });
    toast(`Feed tuned for ${PERSONAS.find((x) => x.id === p)!.label.toLowerCase()}s`);
  };
  return (
    <section className="lsec" id="personas">
      <div className="lsec__in">
        <header className="lsec__head">
          <p className="eyebrow">05 · Your style</p>
          <h2 className="lsec__title serif">
            Built for how <em>you</em> trade.
          </h2>
          <p className="lsec__lede">Pick one and Tudumm opens with the evidence that matters to you first.</p>
        </header>
        <div className="personas">
          {PERSONAS.map((p, i) => (
            <button key={p.id} type="button" className="persona" onClick={() => pick(p.id)}>
              <span className="persona__n mono">0{i + 1}</span>
              <span className="persona__t serif">{p.label}</span>
              <span className="persona__d">{p.blurb}</span>
              <span className="persona__go mono">
                Start here <ArrowRight size={13} aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- extension ---------------- */
function ExtensionSection() {
  const { picks } = useShowcase();
  const rel = picks[0] ?? null;
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/__tudumm/ext-status", { cache: "no-store" })
      .then((r) => (r.ok && (r.headers.get("content-type") ?? "").includes("json") ? r.json() : null))
      .then((j: { preview?: boolean; path?: string } | null) => {
        if (alive && j?.preview && j.path) setPreview(j.path);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const copy = (text: string) => {
    const done = () => toast(`Copied ${text}`);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => toast("Copy blocked: select the text instead"));
    else toast("Copy isn’t available here: select the text instead");
  };
  return (
    <section className="lsec lsec--ext" id="extension">
      <div className="lsec__in">
        <header className="lsec__head lsec__head--split">
          <div>
            <p className="eyebrow">06 · Chrome extension</p>
            <h2 className="lsec__title serif">
              The reading, <em>on the chart you already use.</em>
            </h2>
          </div>
          <p className="lsec__lede">
            TradingView, Yahoo Finance, Google Finance, Kite and NSE: Tudumm spots the symbol and pins the consideration to the corner of
            the page. One click opens the full card in a side panel.
          </p>
        </header>
        <div className="ext">
          {rel ? (
            <>
              <BrowserMock inst={rel} />
              <div className="ext__popup" aria-label="Extension popup preview">
                <div className="ext__popup-head">
                  <LogoMark size={18} />
                  <span className="serif">tudumm</span>
                  <EngineTag />
                </div>
                <p className="eyebrow ext__popup-lab">On this page</p>
                <SignalCard inst={rel} linkTo={`/app/i/${rel.symbol}`} />
              </div>
            </>
          ) : (
            <LiveUnavailable compact />
          )}
        </div>
        <div className="install">
          <div className="install__head">
            <h3 className="serif">Add it to Chrome</h3>
            <p className="t2">It isn't in the Chrome Web Store yet, so you add it by hand. It takes about a minute, on a computer.</p>
          </div>
          <ol className="install__steps">
            <li>
              <span className="mono install__n">1</span>
              <div>
                <a className="u-link" href="/downloads/tudumm-extension.zip" download onClick={() => track("extension_download", { from: "landing" })}>
                  Download the extension
                </a>{" "}
                and unzip it. Keep the folder: Chrome runs the extension from there.
              </div>
            </li>
            <li>
              <span className="mono install__n">2</span>
              <div>
                Open <code className="mono">chrome://extensions</code> in Chrome (paste it into the address bar).
                <button type="button" className="btn btn--sm install__copy" onClick={() => copy("chrome://extensions")}>
                  <Copy size={13} aria-hidden="true" /> Copy
                </button>
              </div>
            </li>
            <li>
              <span className="mono install__n">3</span>
              <div>
                Switch on <b>Developer mode</b>, at the top right.
              </div>
            </li>
            <li>
              <span className="mono install__n">4</span>
              <div>
                Click <b>Load unpacked</b> and choose the unzipped folder. Then open a chart on any of the sites above.
              </div>
            </li>
          </ol>
          {preview && (
            <a className="btn install__preview" href={preview} target="_blank" rel="noreferrer" onClick={() => track("extension_preview", { from: "landing" })}>
              <Puzzle size={15} aria-hidden="true" /> Open the extension preview (no install)
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

function BrowserMock({ inst }: { inst: Instrument }) {
  const q = useApi<CandlesRes>(`landing:candles:${inst.symbol}:1D`, () => marketApi.candles(inst.symbol, "1D", 56), { staleMs: 300_000 });
  const bars = (q.data?.bars ?? []).slice(-56);
  const s = inst.signal;
  const trade = isTrade(s) ? s : null;
  const t = useTick(inst.symbol);
  const lo = Math.min(...bars.map((c) => c.l), ...(trade ? [trade.stop, trade.target2] : []));
  const hi = Math.max(...bars.map((c) => c.h), ...(trade ? [trade.stop, trade.target2] : []));
  const W = 560;
  const H = 230;
  const y = (v: number) => 10 + (1 - (v - lo) / (hi - lo || 1)) * (H - 20);
  const bw = W / Math.max(1, bars.length);
  const exch = (inst.exchange || "NSE").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (
    <figure className="bmock" aria-label="Preview of the Tudumm chip on a chart site">
      <div className="bmock__bar">
        <span className="bmock__dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="bmock__url mono">tradingview.com/chart/?symbol={exch}%3A{inst.symbol}</span>
        <span className="bmock__ext" aria-hidden="true">
          <LogoMark size={16} tile />
        </span>
      </div>
      <div className="bmock__page">
        <div className="bmock__sym mono">
          <b>{inst.symbol}</b> {inst.exchange} · 1D · <span>{fmtPrice(inst, t.price, { currency: false })}</span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="bmock__chart" preserveAspectRatio="none" aria-hidden="true">
          {bars.map((c, i) => {
            const up = c.c >= c.o;
            const x = i * bw + bw / 2;
            return (
              <g key={c.t} stroke={up ? "#3DD68C" : "#FF5C4D"} fill={up ? "#3DD68C" : "#FF5C4D"} opacity="0.85">
                <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} strokeWidth="1" />
                <rect x={x - bw * 0.3} width={bw * 0.6} y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} />
              </g>
            );
          })}
          {trade && bars.length > 0 && (
            <>
              <line x1="0" x2={W} y1={y(trade.stop)} y2={y(trade.stop)} stroke="#FF5C4D" strokeDasharray="4 4" opacity="0.6" />
              <line x1="0" x2={W} y1={y(trade.target2)} y2={y(trade.target2)} stroke="#3DD68C" strokeDasharray="4 4" opacity="0.6" />
            </>
          )}
        </svg>
        <div className="xchip" role="img" aria-label={`Tudumm chip: ${inst.symbol} ${trade ? `${sideWord(trade.direction)} ${Math.round(trade.confidence * 100)}%` : "no consideration yet"}`}>
          <LogoMark size={16} />
          <b className="mono">{inst.symbol}</b>
          {trade ? (
            <span className={`mono ${trade.direction === "LONG" ? "c-long" : "c-short"}`}>
              {trade.direction === "LONG" ? "▲" : "▼"} {sideWord(trade.direction)} {Math.round(trade.confidence * 100)}%
            </span>
          ) : (
            <span className="mono c-neutral">NO CONSIDERATION YET</span>
          )}
        </div>
      </div>
      <figcaption className="mono t3">
        Preview of the chip on a chart site · {bars.length ? `last ${bars.length} trading days, real prices` : q.error ? "chart data unavailable" : "loading bars…"}
      </figcaption>
    </figure>
  );
}

/* ---------------- pricing ---------------- */
function Pricing() {
  const caps = useCaps();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let seen = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (seen || !entries.some((e) => e.isIntersecting)) return;
        seen = true;
        track("plan_view", { from: "landing" });
        io.disconnect();
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <section className="lsec" id="pricing" ref={ref}>
      <div className="lsec__in">
        <header className="lsec__head">
          <p className="eyebrow">07 · Pricing</p>
          <h2 className="lsec__title serif">
            The considerations are free. <em>Pay to be told in time.</em>
          </h2>
          <p className="lsec__lede">Every paid plan is one payment for 30 days. It never renews by itself, so there's nothing to cancel.</p>
        </header>
        <PlanCards from="landing" />
        <p className="plans__note t3">
          {caps.payments ? "" : "Payments aren't open yet, so nobody can be charged. "}
          <Link to="/app/plans" className="u-link">
            Compare plans in full
          </Link>
        </p>
      </div>
    </section>
  );
}

function NightlySection() {
  if (!useNightlyOpen()) return null;
  return (
    <section className="lsec" id="nightly">
      <div className="lsec__in">
        <NightlyCard from="landing" />
      </div>
    </section>
  );
}

/* ---------------- footer ---------------- */
function LandingFooter() {
  return (
    <footer className="lfoot">
      <div className="lfoot__in">
        <div className="lfoot__brand">
          <Wordmark height={34} />
          <p className="serif lfoot__vision">Considerations on Indian markets, with the reasons and the record.</p>
        </div>
        <nav className="lfoot__nav" aria-label="Footer">
          <div>
            <p className="eyebrow">In the app</p>
            <Link to="/app">Momentum</Link>
            <Link to="/app/segments">Segments</Link>
            <Link to="/app/profile">Profile</Link>
          </div>
          <div>
            <p className="eyebrow">Read</p>
            <a href="/stocks">Share prices, explained</a>
            <a href="/lists">Gainers, losers and more</a>
            <a href="/market">The market today</a>
            <a href="/sectors">Sectors</a>
            <a href="/learn">Guides</a>
            <a href="/hi/learn" lang="hi">हिन्दी में सीखें</a>
          </div>
          <div>
            <p className="eyebrow">On this page</p>
            <a href="#layers">Five layers</a>
            <a href="#sit-out">When it waits</a>
            <a href="#extension">Extension</a>
            <a href="#pricing">Pricing</a>
          </div>
          <div>
            <p className="eyebrow">Legal & help</p>
            <LegalLinks />
          </div>
        </nav>
        <div className="lfoot__legal">
          <p className="disclaimer">{BETA_DISCLAIMER}</p>
          <p className="disclaimer">At launch, Tudumm will register where required (e.g., as a SEBI Research Analyst in India).</p>
          <p className="disclaimer">
            © 2026 Tudumm · beta
          </p>
        </div>
      </div>
    </footer>
  );
}
