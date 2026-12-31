import { SinceThen } from "../../components/SinceThen";
import { MEANING, sideFull, sideWord } from "../../engine/words";
import { useSegments } from "../../api/segments";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { Bookmark, BookmarkCheck, Check, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { Strikes } from "../../components/Strikes";
import { EmptyState, Switch } from "../../components/ui";
import { usePageTitle } from "../../components/hooks";
import { instruments, STYLE_LABEL, getInstrument, rAt, riskPerUnit, useDataset } from "../../engine/universe";
import { useData } from "../../components/DataProvider";
import { FreshnessBadge, LiveUnavailable, NAState, fmtAsOf } from "../../components/badges";
import { DirectionPill, distanceToZone, LivePrice } from "../../components/signal";
import { isIndian, marketApi, type FnoRow } from "../../api/market";
import { useApi } from "../../api/useApi";
import { track } from "../../api/events";
import type { Instrument, LiveStatus, Style, TradeSignal } from "../../engine/types";
import { isTrade } from "../../engine/types";
import { issuedAtMs, useNow, useStatuses, useTick } from "../../engine/live";
import { trackingStore, toggleIn, useProfile, useStore, watchlistStore } from "../../engine/profile";
import { closeness } from "../../engine/readiness";
import { mood, moodForce, sectorMoods, type Side } from "../../engine/mood";
import { CallAlertBell, toggleTracking, useCallAlert } from "../../components/callAlerts";
import { HowItDecides } from "../../components/Readiness";
import { MoodChecks, MoodIcon, MoodRing, MoodScale, MoodTag } from "../../components/Mood";
import { Futures } from "../../components/Futures";
import { SetupCard } from "../../components/SetupCard";
import { fmtLevel, fmtMoney, fmtPrice, fmtR, fmtSignedPct, arrow, upDown } from "../../engine/format";

type Sort = "confidence" | "newest" | "rr";
type DirF = "all" | "LONG" | "SHORT";
type StatusF = "all" | "active" | "pending" | "t1_hit";
type Seg = "all" | "stocks" | "fno" | "commodity" | "currency";
const SEGS: [Seg, string][] = [
  ["all", "All"],
  ["stocks", "Stocks"],
  ["fno", "Futures & Options"],
  ["commodity", "Commodity"],
  ["currency", "Currency"],
];

const STYLES: Style[] = ["intraday", "swing", "positional", "investing"];

export function Momentum() {
  usePageTitle("/app");
  const ds = useDataset();
  const data = useData();
  const statuses = useStatuses();
  const { openSetup } = useOutletContext<{ openSetup: () => void }>();
  // No style is filtered out by default: a filter picked from the profile used to hide open calls.
  const [styles, setStyles] = useState<Style[]>([]);
  const [seg, setSeg] = useState<Seg>("all");
  const pricesOnly = seg === "commodity" || seg === "currency";
  const more = useSegments(seg !== "all" && seg !== "stocks");
  const [dir, setDir] = useState<DirF>("all");
  const [status, setStatus] = useState<StatusF>("all");
  const [sort, setSort] = useState<Sort>("confidence");
  const [showSit, setShowSit] = useState(true);
  const [side, setSide] = useState<Side | null>(null);
  const [sector, setSector] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // filter_change (debounced; skip the initial render)
  const firstFilter = useRef(true);
  useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    const t = window.setTimeout(
      () => track("filter_change", { segment: seg, styles: styles.join(","), dir, status, sort, showSit, live: true }),
      800,
    );
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seg, styles, dir, status, sort, showSit]);

  const resetFilters = () => {
    setSeg("all");
    setSide(null);
    setSector(null);
    setStyles([]);
    setDir("all");
    setStatus("all");
    setSort("confidence");
    setShowSit(true);
  };
  const isDefault =
    side === null &&
    sector === null &&
    dir === "all" &&
    status === "all" &&
    sort === "confidence" &&
    showSit &&
    styles.length === 0;

  const list = useMemo(() => {
    const out = instruments.filter((inst) => {
      if (seg === "stocks" && inst.assetClass === "index") return false;
      const st = statuses[inst.symbol];
      const s = inst.signal;
      if (st === "sit_out" || !isTrade(s)) return showSit && status === "all";
      if (styles.length && !styles.includes(s.style)) return false;
      if (dir !== "all" && s.direction !== dir) return false;
      if (status !== "all" && st !== status) return false;
      return true;
    });
    const conf = (i: Instrument) => (isTrade(i.signal) ? i.signal.confidence : -1);
    const rr = (i: Instrument) => (isTrade(i.signal) ? i.signal.rr2 : -1);
    out.sort((a, b) => {
      const sa = statuses[a.symbol] === "sit_out" ? 1 : 0;
      const sb = statuses[b.symbol] === "sit_out" ? 1 : 0;
      if (sort !== "newest" && sa !== sb) return sa - sb;
      // without a call: the strongest readings first
      if (sa && sb) return moodForce(b.signal) - moodForce(a.signal);
      if (sort === "confidence") return conf(b) - conf(a);
      if (sort === "rr") return rr(b) - rr(a);
      return issuedAtMs(b) - issuedAtMs(a);
    });
    return out;
    // ds: re-run when a live poll swaps the dataset
  }, [seg, styles, dir, status, sort, showSit, statuses, ds]);
  const bySegment = useMemo(() => instruments.filter((i) => seg !== "stocks" || i.assetClass !== "index"), [seg, ds]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownList = list.filter((i) => (!side || mood(i.signal).side === side) && (!sector || i.sector === sector));

  const toggleStyle = (s: Style) => setStyles((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]));
  const live_ = instruments.filter((i) => ["active", "pending", "t1_hit"].includes(statuses[i.symbol])).length;
  const closest = [...instruments].filter((i) => statuses[i.symbol] === "sit_out").sort((a, b) => closeness(b.signal) - closeness(a.signal))[0];

  if (data.phase !== "ready") {
    return (
      <div className="feed">
        <div className="feed__main">
          <h1 className="sr-only">Momentum</h1>
          <LiveUnavailable />
        </div>
      </div>
    );
  }

  return (
    <div className="feed">
      <div className="feed__main">
        <h1 className="sr-only">Momentum</h1>
        <SideBar list={bySegment} side={side} pick={setSide} sector={sector} pickSector={setSector} />
        <WatchStrip />
        <SinceThen />

        <div className="mfilters">
          <div className="mfilters__seg" role="group" aria-label="Segment">
            <div className="filters__chips">
              {SEGS.map(([id, label]) => (
                <button key={id} type="button" className="fchip" aria-pressed={seg === id} onClick={() => setSeg(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        <button
          type="button"
          className="btn btn--sm mfilters__more"
          aria-expanded={filtersOpen}
          aria-controls="feed-filters"
          onClick={() => setFiltersOpen((o) => !o)}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          Filters{!isDefault ? " · on" : ""}
        </button>
        </div>
        <div className={`filters ${filtersOpen ? "is-open" : ""}`} role="group" aria-label="Filters" id="feed-filters">
          <div className="filters__row">
            <span className="filters__lab eyebrow">Style</span>
            <div className="filters__chips">
              {STYLES.map((s) => (
                <button key={s} type="button" className="fchip" aria-pressed={styles.includes(s)} disabled={pricesOnly} onClick={() => toggleStyle(s)}>
                  {STYLE_LABEL[s]}
                </button>
              ))}
              {styles.length === 0 && <span className="filters__hint">All styles</span>}
            </div>
          </div>
          <div className="filters__row filters__row--tools" hidden={pricesOnly}>
            <label className="filters__sel">
              <span className="eyebrow">Direction</span>
              <select className="select" value={dir} onChange={(e) => setDir(e.target.value as DirF)}>
                <option value="all">All</option>
                <option value="LONG">▲ Pick (buy)</option>
                <option value="SHORT">▼ Drop (sell)</option>
              </select>
            </label>
            <label className="filters__sel">
              <span className="eyebrow">Status</span>
              <select className="select" value={status} onChange={(e) => setStatus(e.target.value as StatusF)}>
                <option value="all">All</option>
                <option value="active">Active</option>
                <option value="pending">Entry pending</option>
                <option value="t1_hit">T1 hit</option>
              </select>
            </label>
            <label className="filters__sel">
              <span className="eyebrow">Sort</span>
              <select className="select" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="confidence">Confidence</option>
                <option value="newest">Newest</option>
                <option value="rr">R:R (to T2)</option>
              </select>
            </label>
            <Switch checked={showSit} onChange={setShowSit}>
              Show instruments without a consideration
            </Switch>
            <button type="button" className="btn btn--ghost btn--sm filters__reset" onClick={resetFilters} disabled={isDefault}>
              <RotateCcw size={13} aria-hidden="true" /> Reset
            </button>
          </div>
        </div>

        <p className="feed__count mono" aria-live="polite">
          {pricesOnly ? `${more.data?.[seg].items.length ?? 0} futures · prices only, no considerations yet` : `${shownList.length} of ${instruments.length} instruments`}
        </p>

        {pricesOnly ? (
          <Futures kind={seg} prices={more.data?.[seg]} loading={more.loading} failed={!!more.error && !more.data} retry={more.reload} />
        ) : shownList.length === 0 ? (
          <EmptyState
            title="Nothing matches these filters."
            action={
              <button type="button" className="btn" onClick={resetFilters}>
                <RotateCcw size={14} aria-hidden="true" /> Show everything
              </button>
            }
          >
            Try another reading or a wider filter.
          </EmptyState>
        ) : (
          <FeedSections list={shownList} statuses={statuses} filtered={live_ > 0 && !isDefault} onReset={resetFilters} options={seg === "fno"} fno={seg === "fno" ? more.data?.fno : undefined} />
        )}
      </div>

      <aside className="rail" aria-label="Status, watched instruments and your risk">
        <SetupCard onSetup={openSetup} symbol={closest?.symbol ?? "NIFTY"} />
        <CallAlerts />
        <EngineCadence />
        <AwaitingData />
        <LastResults />
        {!showSit && <SitOutList />}
        <YourRisk />
      </aside>
    </div>
  );
}

/* ---------- feed: every instrument gets the same card, open calls first ---------- */
function isSitOut(inst: Instrument, statuses: Record<string, LiveStatus>): boolean {
  return statuses[inst.symbol] === "sit_out" || !isTrade(inst.signal);
}

function FeedSections({ list, statuses, filtered, onReset, fno, options }: { list: Instrument[]; statuses: Record<string, LiveStatus>; filtered: boolean; onReset: () => void; fno?: FnoRow[]; options: boolean }) {
  const [all, setAll] = useState(false);
  const calls = list.filter((i) => !isSitOut(i, statuses));
  const sits = list.filter((i) => isSitOut(i, statuses));
  const shown = [...calls, ...(all ? sits : sits.slice(0, FIRST))];
  return (
    <>
      {!calls.length && filtered && (
        <p className="feed__none t2">
          Your filters are hiding open considerations.{" "}
          <button type="button" className="u-link" onClick={onReset}>
            Show them
          </button>
        </p>
      )}
      <section aria-label="Considerations and readings">
        <ul className={`mgrid ${options ? "mgrid--options" : ""}`}>
          {shown.map((inst) => (
            <li key={inst.symbol}>
              <Card inst={inst} status={statuses[inst.symbol] ?? "sit_out"} options={options} row={fno?.find((r) => r.symbol === inst.symbol)} />
            </li>
          ))}
        </ul>
        {sits.length > FIRST && !all && (
          <button type="button" className="btn opps__more" onClick={() => setAll(true)}>
            Show all {list.length}
          </button>
        )}
      </section>
    </>
  );
}

/** The same parts in the same places for every instrument, so all cards are the same size. Where a stock without a call
 *  gives its reasons, an open call gives its prices; the rest of a call is on the stock's own page. */
function Card({ inst, status, options, row }: { inst: Instrument; status: LiveStatus; options: boolean; row: FnoRow | undefined }) {
  const m = mood(inst.signal);
  const s = isTrade(inst.signal) && status !== "sit_out" ? inst.signal : null;
  return (
    <article className={`mcard ${s ? `mcard--call is-${s.direction.toLowerCase()}` : ""}`} aria-label={`${inst.symbol}: ${s ? sideFull(s.direction) : m.label}`}>
      <div className="mcard__top">
        <MoodRing m={m} />
        <div className="mcard__id">
          <Link to={`/app/i/${inst.symbol}`} className="mcard__link">
            <b className="mono">{inst.symbol}</b>
          </Link>
          <span className="mcard__name">{inst.name}</span>
          <span className="mcard__verdict">
            <span className={`mcard__side is-${m.side ?? "none"}`}>{m.label}</span>
            {s && <DirectionPill direction={s.direction} size="sm" />}
          </span>
        </div>
        <span className="mcard__bell">{s ? <TrackIcon symbol={inst.symbol} /> : <CallAlertBell symbol={inst.symbol} from="momentum" />}</span>
      </div>
      <div className="mcard__px">
        <LivePrice inst={inst} showChange />
        <FreshnessBadge inst={inst} compact />
      </div>
      <MoodScale m={m} />
      {s ? <CallPrices inst={inst} s={s} /> : <p className="mcard__why" title={m.why}>{m.why}</p>}
      {s ? <CallStatus inst={inst} s={s} status={status} /> : <MoodChecks m={m} />}
      {options && <FnoLine row={row} />}
      {options && <Strikes inst={inst} future={row?.future} card from="momentum" />}
    </article>
  );
}

function CallPrices({ inst, s }: { inst: Instrument; s: TradeSignal }) {
  return (
    <dl className="mcard__levels mono">
      <div>
        <dt title={sideFull(s.direction)}>{sideWord(s.direction)}</dt>
        <dd>
          {fmtLevel(inst, s.entryLow)}–{fmtLevel(inst, s.entryHigh)}
        </dd>
      </div>
      <div>
        <dt title={MEANING}>Safe</dt>
        <dd className="c-short">{fmtLevel(inst, s.stop)}</dd>
      </div>
      <div>
        <dt>Targets</dt>
        <dd className="c-long">
          {fmtLevel(inst, s.target1)}, {fmtLevel(inst, s.target2)}
        </dd>
      </div>
      <div>
        <dt>Score</dt>
        <dd>{Math.round(s.confidence * 100)}%</dd>
      </div>
    </dl>
  );
}

function CallStatus({ inst, s, status }: { inst: Instrument; s: TradeSignal; status: LiveStatus }) {
  const { price } = useTick(inst.symbol);
  const r = rAt(s, price);
  const filled = status === "active" || status === "t1_hit";
  return (
    <p className="mcard__status">
      <b>{status === "pending" ? "Waiting for entry" : status === "t1_hit" ? "Target 1 reached" : "Active"}</b>
      {Number.isFinite(r) && <span className={`mono ${filled ? upDown(r) : ""}`}>{filled ? `${fmtR(r)} open` : `${fmtSignedPct(-distanceToZone(s, price))} to entry`}</span>}
    </p>
  );
}

function TrackIcon({ symbol }: { symbol: string }) {
  const on = useStore(trackingStore).includes(symbol);
  return (
    <button type="button" className={`callbell ${on ? "is-on" : ""}`} aria-pressed={on} aria-label={on ? `Stop tracking ${symbol}` : `Track the ${symbol} consideration`} title={on ? "Stop tracking this consideration" : "Track this consideration"} onClick={() => toggleTracking(symbol)}>
      {on ? <BookmarkCheck size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />}
    </button>
  );
}

/** With Futures & Options picked, each row also says what futures and options traders are doing. */
function FnoLine({ row }: { row: FnoRow | undefined }) {
  const parts = !row || row.expired ? [] : [row.buildUp, row.pcr !== null && `put/call ${row.pcr.toFixed(2)}`].filter(Boolean);
  return <span className="mcard__fno">{parts.join(" · ") || "Futures and options figures arrive after the close"}</span>;
}

const SIDES: { side: Side; label: string }[] = [
  { side: "bull", label: "Bull" },
  { side: "neutral", label: "Neutral" },
  { side: "bear", label: "Bear" },
];
const FIRST = 18;

/** How much of the market reads each way. Each count filters the page. */
function SideBar({ list, side, pick, sector, pickSector }: { list: Instrument[]; side: Side | null; pick: (s: Side | null) => void; sector: string | null; pickSector: (s: string | null) => void }) {
  const sides = list.map((i) => mood(i.signal).side);
  const n = (x: Side) => sides.filter((s) => s === x).length;
  return (
    <section className="mbar" aria-label="The market now">
      <div className="mbar__keys" role="group" aria-label="Filter by reading">
        {SIDES.map((x) => (
          <button key={x.side} type="button" className={`mbar__key mbar__key--${x.side}`} aria-pressed={side === x.side} onClick={() => pick(side === x.side ? null : x.side)}>
            <MoodIcon side={x.side} size={40} />
            <span>
              <b>{n(x.side)}</b>
              <small>{x.label}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="mbar__line" aria-hidden="true">
        {SIDES.map((x) => (n(x.side) ? <i key={x.side} className={`is-${x.side}`} style={{ flexGrow: n(x.side) }} /> : null))}
      </div>
      <Sectors list={list} sector={sector} pick={pickSector} />
      <HowItDecides />
    </section>
  );
}

/** Which sectors lean up or down, strongest first. Closed until asked for, so the cards stay near the top. */
function Sectors({ list, sector, pick }: { list: Instrument[]; sector: string | null; pick: (s: string | null) => void }) {
  const { all, sectors } = sectorMoods(list);
  if (!all) return null;
  return (
    <details className="howto sectors">
      <summary>
        Whole market: <b className={`is-${all.side}`}>{all.label}</b>
        {sector ? ` · Showing ${sector}` : " · See each sector"}
      </summary>
      <ul>
        {sectors.map((x) => (
          <li key={x.name}>
            <button type="button" aria-pressed={sector === x.name} onClick={() => pick(sector === x.name ? null : x.name)}>
              <b>{x.name}</b>
              <i className="sectors__bar" aria-hidden="true">
                <i className={x.score < 0 ? "is-bear" : "is-bull"} style={{ [x.score < 0 ? "right" : "left"]: "50%", width: `${Math.min(50, Math.abs(x.score) / 2)}%` }} />
              </i>
              <span className={`is-${x.side}`}>{x.label}</span>
              <small>
                {x.bull} up · {x.bear} down
              </small>
            </button>
          </li>
        ))}
      </ul>
      <p className="t3">The average reading of the stocks Tudumm follows, not of every stock in the sector. Tap one to see its stocks.</p>
    </details>
  );
}

/* ---------- watchlist strip ---------- */
function WatchStrip() {
  const list = useStore(watchlistStore);
  if (!list.length) return null;
  return (
    <div className="wstrip" aria-label="Your watchlist">
      <span className="eyebrow">Watchlist</span>
      {list.map((s) => (
        <WatchPill key={s} symbol={s} />
      ))}
    </div>
  );
}
function WatchPill({ symbol }: { symbol: string }) {
  const inst = getInstrument(symbol);
  const t = useTick(symbol);
  if (!inst) {
    return (
      <Link to={`/app/i/${symbol}`} className="wpill" title="No live price for this instrument yet">
        <b className="mono">{symbol}</b>
        <span className="mono t3">no data</span>
      </Link>
    );
  }
  const chg = ((t.price - inst.prevClose) / inst.prevClose) * 100;
  return (
    <Link to={`/app/i/${symbol}`} className="wpill">
      <b className="mono">{symbol}</b>
      <span className="mono">{fmtPrice(inst, t.price, { currency: false })}</span>
      <span className={`mono ${upDown(chg)}`}>
        {arrow(chg)} {fmtSignedPct(chg)}
      </span>
    </Link>
  );
}

/* ---------- right rail ---------- */
/** One switch for every instrument on the watchlist (Intermediate). */
function CallAlerts() {
  const list = useStore(watchlistStore);
  const a = useCallAlert("*", "signals-rail");
  if (!a.available) return null;
  return (
    <section className="panel rpanel">
      <header className="panel__head">
        <span className="eyebrow">New-consideration alerts</span>
        <span className="chip chip--brand">Intermediate</span>
      </header>
      <div className="panel__body cadence">
        <Switch checked={a.on} onChange={() => void a.toggle()}>
          Every consideration on my watchlist
        </Switch>
        {list.length === 0 ? (
          <p className="t3">
            Your watchlist is empty.{" "}
            <button type="button" className="u-link" onClick={() => watchlistStore.set(instruments.map((i) => i.symbol))}>
              Watch all {instruments.length} instruments
            </button>
          </p>
        ) : (
          <p className="t3">Covers {list.length === 1 ? "1 instrument" : `${list.length} instruments`}. Or use the bell on a single instrument, free.</p>
        )}
      </div>
    </section>
  );
}

const RESULT: Record<string, string> = { target: "Target 2 hit", trailed: "Breakeven after T1", stopped: "Stopped out", expired: "Expired", invalidated: "Closed early" };
function LastResults() {
  const q = useApi("signals:ledger", () => marketApi.ledgerAll(), { refreshMs: 300_000, staleMs: 60_000 });
  const last = (q.data ?? []).filter((e) => e.type === "close" && isIndian(e)).slice(-4).reverse();
  if (!last.length) return null;
  return (
    <section className="panel rpanel">
      <header className="panel__head">
        <span className="eyebrow">Last results</span>
      </header>
      <ul className="lastres">
        {last.map((e) => (
          <li key={e.seq}>
            <span>
              <b className="mono">{e.symbol}</b> <span className="t3">{RESULT[e.outcome ?? ""] ?? "Closed"}</span>
            </span>
            <span className={`mono ${(e.r ?? 0) > 0 ? "c-long" : (e.r ?? 0) < 0 ? "c-short" : "t3"}`}>{fmtR(e.r ?? 0)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SitOutList() {
  const sits = instruments.filter((i) => i.signal.status === "sit_out");
  return (
    <section className="panel rpanel">
      <header className="panel__head">
        <span className="eyebrow">No consideration yet</span>
        <span className="mono t3 rpanel__meta">{sits.length}</span>
      </header>
      <ul className="sitlist">
        {sits.map((i) => (
          <li key={i.symbol}>
            <Link to={`/app/i/${i.symbol}`} className="sitlist__item">
              <span className="sitlist__top">
                <b className="mono">{i.symbol}</b>
                <MoodTag s={i.signal} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function YourRisk() {
  const profile = useProfile();
  const tracked = useStore(trackingStore);
  const statuses = useStatuses();
  const perTrade = (profile.capital * profile.riskPct) / 100;
  const items = tracked
    .map((s) => getInstrument(s))
    .filter((i): i is Instrument => !!i && isTrade(i.signal))
    .map((i) => ({ inst: i, status: statuses[i.symbol] }));
  const open = items.filter((x) => x.status === "active");
  const be = items.filter((x) => x.status === "t1_hit");
  const pend = items.filter((x) => x.status === "pending");
  const total = perTrade * open.length;
  const pctOfCap = (total / profile.capital) * 100;
  return (
    <section className="panel rpanel">
      <header className="panel__head">
        <span className="eyebrow">Your risk</span>
        <Link to="/app/profile" className="u-link rpanel__meta">
          Edit
        </Link>
      </header>
      <div className="panel__body risk">
        <dl className="risk__grid mono">
          <div>
            <dt>Capital</dt>
            <dd>{fmtMoney(profile.capital)}</dd>
          </div>
          <div>
            <dt>Risk / trade</dt>
            <dd>
              {profile.riskPct}% · {fmtMoney(perTrade)}
            </dd>
          </div>
          <div>
            <dt>Tracking (active)</dt>
            <dd>{open.length}</dd>
          </div>
        </dl>
        <div className="risk__total">
          <span className="eyebrow">Total open risk</span>
          <span className="risk__num mono">{fmtMoney(total)}</span>
          <span className="risk__bar" aria-hidden="true">
            <i style={{ width: `${Math.min(100, pctOfCap * 10)}%` }} className={pctOfCap > 6 ? "is-hot" : ""} />
          </span>
          <span className="t3 risk__pct mono">
            {pctOfCap.toFixed(2)}% of capital{pctOfCap > 6 ? " · heavy: consider fewer concurrent trades" : ""}
          </span>
        </div>
        {items.length === 0 ? (
          <p className="risk__hint">
            Press <b>Track</b> on any active card to add its risk here. Capital × risk % × tracked active considerations.
          </p>
        ) : (
          <ul className="rlist">
            {items.map(({ inst, status }) => (
              <li key={inst.symbol}>
                <Link to={`/app/i/${inst.symbol}`} className="rlist__link mono">
                  {inst.symbol}
                </Link>
                <span className="t3">
                  {status === "active"
                    ? fmtMoney(perTrade)
                    : status === "t1_hit"
                      ? "0 · Safe now at entry"
                      : "not filled yet"}
                </span>
                <button
                  type="button"
                  className="btn btn--ghost btn--icon btn--sm"
                  aria-label={`Stop tracking ${inst.symbol}`}
                  onClick={() => toggleIn(trackingStore, inst.symbol)}
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {(be.length > 0 || pend.length > 0) && (
          <p className="risk__hint">
            {be.length > 0 && (
              <>
                <Check size={12} aria-hidden="true" /> {be.length} at breakeven adds no risk.{" "}
              </>
            )}
            {pend.length > 0 && (
              <>
                {pend.length} pending would add {fmtMoney(perTrade * pend.length)} if filled.
              </>
            )}
          </p>
        )}
        <p className="risk__fine t3">
          Per-trade risk sized from the distance to Safe ({items[0] ? `e.g. ${items[0].inst.symbol} risks ${riskPerUnit(items[0].inst.signal as never).toFixed(2)} per unit` : "see any instrument's sizer"}).
        </p>
      </div>
    </section>
  );
}

/* ---------- engine cadence ---------- */
function EngineCadence() {
  const now = useNow(30_000);
  const h = useApi("market:health", () => marketApi.health(), { refreshMs: 60_000, staleMs: 30_000 });
  const statuses = useStatuses();
  const last = h.data?.lastRunAt ? Date.parse(h.data.lastRunAt) : NaN;
  const mins = Number.isFinite(last) ? Math.max(0, Math.round((now - last) / 60_000)) : null;
  const liveN = instruments.filter((i) => ["active", "pending", "t1_hit"].includes(statuses[i.symbol])).length;
  const bad = (h.data?.sources ?? []).filter((x) => !x.ok);
  return (
    <section className="panel rpanel">
      <header className="panel__head">
        <span className="eyebrow">Status</span>
        <span className="mono t3 rpanel__meta">{liveN} open</span>
      </header>
      <div className="panel__body cadence">
        {h.error && !h.data ? (
          <NAState title="Status unavailable" reason="Couldn't check the latest status. Prices and considerations above are from the last refresh." />
        ) : (
          <>
            <p className="cadence__main">
              Considerations checked
              <span className="mono t2"> {mins === null ? (h.data ? "not yet" : "…") : mins === 0 ? "just now" : `${mins} min ago`}</span>
            </p>
            {bad.length > 0 && (
              <p className="cadence__warn mono">
                Some market data is delayed right now. Check each price's freshness before acting.
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function AwaitingData() {
  const d = useData();
  if (!d.unavailable.length) return null;
  return (
    <section className="panel rpanel">
      <header className="panel__head">
        <span className="eyebrow">Awaiting data</span>
        <span className="mono t3 rpanel__meta">{d.unavailable.length}</span>
      </header>
      <ul className="sitlist">
        {d.unavailable.map((u) => (
          <li key={u.symbol}>
            <div className="sitlist__item">
              <span className="sitlist__top">
                <b className="mono">{u.symbol}</b>
              </span>
              <span className="sitlist__why">{u.reason}</span>
            </div>
          </li>
        ))}
      </ul>
      {d.lastPollAt && <p className="src-line mono rpanel__foot">checked {fmtAsOf(new Date(d.lastPollAt).toISOString())}</p>}
    </section>
  );
}
