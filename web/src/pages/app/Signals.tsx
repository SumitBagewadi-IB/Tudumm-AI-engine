import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { Check, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { SignalCard } from "../../components/SignalCard";
import { EmptyState, Switch } from "../../components/ui";
import { useDocumentTitle } from "../../components/hooks";
import { instruments, STYLE_LABEL, getInstrument, riskPerUnit, useDataset } from "../../engine/universe";
import { useData } from "../../components/DataProvider";
import { FreshnessBadge, LiveUnavailable, NAState, fmtAsOf } from "../../components/badges";
import { LivePrice } from "../../components/signal";
import { isIndian, marketApi, type FnoRow } from "../../api/market";
import { useApi } from "../../api/useApi";
import { track } from "../../api/events";
import type { Instrument, LiveStatus, Style } from "../../engine/types";
import { isTrade } from "../../engine/types";
import { issuedAtMs, useNow, useStatuses, useTick } from "../../engine/live";
import { segmentPace } from "../../engine/sessions";
import { trackingStore, toggleIn, useProfile, useStore, watchlistStore } from "../../engine/profile";
import { closeness, verdict, type Tone } from "../../engine/readiness";
import { CallAlertBell, useCallAlert } from "../../components/callAlerts";
import { CheckStrip, HowItDecides, VerdictTag } from "../../components/Readiness";
import { day, Futures } from "../../components/Futures";
import { OppsStrip } from "../../components/opps";
import { SetupCard } from "../../components/SetupCard";
import { fmtMoney, fmtPrice, fmtR, fmtSignedPct, arrow, upDown } from "../../engine/format";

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

export function Signals() {
  useDocumentTitle("Signals · Tudumm");
  const ds = useDataset();
  const data = useData();
  const statuses = useStatuses();
  const { openSetup } = useOutletContext<{ openSetup: () => void }>();
  // No style is filtered out by default: a filter picked from the profile used to hide open calls.
  const [styles, setStyles] = useState<Style[]>([]);
  const [seg, setSeg] = useState<Seg>("all");
  const pricesOnly = seg === "commodity" || seg === "currency";
  const more = useApi(seg === "all" || seg === "stocks" ? null : "market:segments", marketApi.segments, { refreshMs: 5_000, pace: segmentPace });
  const [dir, setDir] = useState<DirF>("all");
  const [status, setStatus] = useState<StatusF>("all");
  const [sort, setSort] = useState<Sort>("confidence");
  const [showSit, setShowSit] = useState(true);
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
    setStyles([]);
    setDir("all");
    setStatus("all");
    setSort("confidence");
    setShowSit(true);
  };
  const isDefault =
    seg === "all" &&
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
      // sit-outs: the ones closest to a call first
      if (sa && sb) return closeness(b.signal) - closeness(a.signal);
      if (sort === "confidence") return conf(b) - conf(a);
      if (sort === "rr") return rr(b) - rr(a);
      return issuedAtMs(b) - issuedAtMs(a);
    });
    return out;
    // ds: re-run when a live poll swaps the dataset
  }, [seg, styles, dir, status, sort, showSit, statuses, ds]);

  const toggleStyle = (s: Style) => setStyles((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]));
  const live_ = instruments.filter((i) => ["active", "pending", "t1_hit"].includes(statuses[i.symbol])).length;

  const closest = [...instruments].filter((i) => statuses[i.symbol] === "sit_out").sort((a, b) => closeness(b.signal) - closeness(a.signal))[0];

  if (data.phase !== "ready") {
    return (
      <div className="feed">
        <div className="feed__main">
          <header className="phead">
            <div>
              <p className="eyebrow phead__eyebrow">
                Signals
              </p>
            </div>
          </header>
          <LiveUnavailable />
        </div>
      </div>
    );
  }

  return (
    <div className="feed">
      <div className="feed__main">
        <header className="phead">
          <div>
            <p className="eyebrow phead__eyebrow">
              Signals
            </p>
            <h1 className="phead__title serif">
              {live_ === 0 ? (
                <>
                  No open calls. <em>Here's where everything stands.</em>
                </>
              ) : (
                <>
                  {live_} open {live_ === 1 ? "call" : "calls"}, <em>{instruments.filter((i) => statuses[i.symbol] === "sit_out").length} being watched</em>
                </>
              )}
            </h1>
          </div>
          <p className="phead__note">
            Every call has an entry, a stop, two targets and the condition that cancels it. Calls are informational, not investment advice.
          </p>
        </header>

        <SetupCard onSetup={openSetup} symbol={closest?.symbol ?? "NIFTY"} />
        <OppsStrip />
        <WatchStrip />

        <button
          type="button"
          className="btn filters__toggle"
          aria-expanded={filtersOpen}
          aria-controls="feed-filters"
          onClick={() => setFiltersOpen((o) => !o)}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          Filters{!isDefault ? " · customised" : ""}
          <span className="mono t3">{filtersOpen ? "hide" : "show"}</span>
        </button>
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
          <div className="filters__row">
            <span className="filters__lab eyebrow">Segment</span>
            <div className="filters__chips">
              {SEGS.map(([id, label]) => (
                <button key={id} type="button" className="fchip" aria-pressed={seg === id} onClick={() => setSeg(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="filters__row filters__row--tools" hidden={pricesOnly}>
            <label className="filters__sel">
              <span className="eyebrow">Direction</span>
              <select className="select" value={dir} onChange={(e) => setDir(e.target.value as DirF)}>
                <option value="all">All</option>
                <option value="LONG">▲ Long</option>
                <option value="SHORT">▼ Short</option>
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
              Show instruments without a call
            </Switch>
            <button type="button" className="btn btn--ghost btn--sm filters__reset" onClick={resetFilters} disabled={isDefault}>
              <RotateCcw size={13} aria-hidden="true" /> Reset
            </button>
          </div>
        </div>

        <p className="feed__count mono" aria-live="polite">
          {pricesOnly ? `${more.data?.[seg].items.length ?? 0} futures · prices only, no calls yet` : `${list.length} of ${instruments.length} instruments`}
        </p>

        {pricesOnly ? (
          <Futures kind={seg} prices={more.data?.[seg]} loading={more.loading} failed={!!more.error && !more.data} retry={more.reload} />
        ) : list.length === 0 ? (
          <EmptyState
            title="Nothing matches these filters."
            action={
              <button type="button" className="btn" onClick={resetFilters}>
                <RotateCcw size={14} aria-hidden="true" /> Show everything
              </button>
            }
          >
            Calls only appear when a clear setup forms, so narrow filters can come up empty.
          </EmptyState>
        ) : (
          <FeedSections list={list} statuses={statuses} filtered={live_ > 0 && !isDefault} onReset={resetFilters} fno={seg === "fno" ? more.data?.fno : undefined} />
        )}
      </div>

      <aside className="rail" aria-label="Status, watched instruments and your risk">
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

/* ---------- feed: live calls as cards, sit-outs as uniform rows ---------- */
function isSitOut(inst: Instrument, statuses: Record<string, LiveStatus>): boolean {
  return statuses[inst.symbol] === "sit_out" || !isTrade(inst.signal);
}

function FeedSections({ list, statuses, filtered, onReset, fno }: { list: Instrument[]; statuses: Record<string, LiveStatus>; filtered: boolean; onReset: () => void; fno?: FnoRow[] }) {
  const calls = list.filter((i) => !isSitOut(i, statuses));
  const sits = list.filter((i) => isSitOut(i, statuses));
  return (
    <>
      {calls.length > 0 ? (
        <section aria-label="Live calls">
          <div className="feed__grid">
            {calls.map((inst, i) => (
              <SignalCard key={inst.symbol} inst={inst} revealDelay={i < 9 ? 120 + i * 110 : 0} trackable />
            ))}
          </div>
        </section>
      ) : (
        filtered && (
          <p className="feed__none t2">
            Your filters are hiding open calls.{" "}
            <button type="button" className="u-link" onClick={onReset}>
              Show them
            </button>
          </p>
        )
      )}
      {sits.length > 0 && <Watched list={sits} fno={fno} />}
    </>
  );
}

/** With Futures & Options picked, each row also says what futures and options traders are doing. */
function FnoLine({ inst, row }: { inst: Instrument; row: FnoRow | undefined }) {
  if (!row || row.expired) return null;
  const parts = [row.future && `${day(row.future.expiry)} future ${fmtPrice(inst, row.future.price)}`, row.buildUp, row.pcr !== null && `put/call ${row.pcr.toFixed(2)}`, row.lotSize && `lot ${row.lotSize}`].filter(Boolean);
  return parts.length ? <span className="t3 sitrow__fno">{parts.join(" · ")}</span> : null;
}

const GROUPS: { tone: Tone; label: string }[] = [
  { tone: "up", label: "Up or leaning up" },
  { tone: "down", label: "Down or leaning down" },
  { tone: "flat", label: "Sideways" },
  { tone: "wait", label: "Waiting" },
];
const FIRST = 12;

/** Everything without a call, in plain words, closest to a call first. */
function Watched({ list, fno }: { list: Instrument[]; fno?: FnoRow[] }) {
  const [tone, setTone] = useState<Tone | null>(null);
  const [all, setAll] = useState(false);
  const toneOf = (i: Instrument): Tone => verdict(i.signal)?.tone ?? "wait";
  const groups = GROUPS.map((g) => ({ ...g, n: list.filter((i) => toneOf(i) === g.tone).length })).filter((g) => g.n > 0);
  const picked = tone && groups.some((g) => g.tone === tone) ? tone : null;
  const rows = picked ? list.filter((i) => toneOf(i) === picked) : list;
  const shown = all ? rows : rows.slice(0, FIRST);
  return (
    <section className="sitrows" aria-label="No call yet">
      <header className="sitrows__head">
        <span className="eyebrow">No call yet · closest first</span>
        <span className="mono t3">{list.length}</span>
      </header>
      <div className="mood">
        <div className="mood__bar" aria-hidden="true">
          {groups.map((g) => (
            <i key={g.tone} className={`mood--${g.tone}`} style={{ flexGrow: g.n }} />
          ))}
        </div>
        <div className="mood__keys" role="group" aria-label="Filter by direction">
          {groups.map((g) => (
            <button key={g.tone} type="button" className={`mood__key mood__key--${g.tone}`} aria-pressed={picked === g.tone} onClick={() => setTone(picked === g.tone ? null : g.tone)}>
              <b className="mono">{g.n}</b> {g.label}
            </button>
          ))}
        </div>
      </div>
      <HowItDecides />
      <ul className="sitrows__list">
        {shown.map((inst) => (
          <li key={inst.symbol} className="sitrows__li">
            <Link to={`/app/i/${inst.symbol}`} className="sitrow">
              <span className="sitrow__id">
                <b className="mono">{inst.symbol}</b>
                <span className="sitrow__name t3">{inst.name}</span>
              </span>
              <span className="sitrow__px">
                <LivePrice inst={inst} showChange />
              </span>
              <span className="sitrow__why">
                <VerdictTag s={inst.signal} />
                <span className="t2">{verdict(inst.signal)?.why}</span>
                <FnoLine inst={inst} row={fno?.find((r) => r.symbol === inst.symbol)} />
                <CheckStrip s={inst.signal} />
              </span>
              <span className="sitrow__fresh">
                <FreshnessBadge inst={inst} compact />
              </span>
            </Link>
            <CallAlertBell symbol={inst.symbol} from="signals" />
          </li>
        ))}
      </ul>
      {rows.length > shown.length && (
        <button type="button" className="sitrows__more" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </section>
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
        <span className="eyebrow">New-call alerts</span>
        <span className="chip chip--brand">Intermediate</span>
      </header>
      <div className="panel__body cadence">
        <Switch checked={a.on} onChange={() => void a.toggle()}>
          Every call on my watchlist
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
        <Link to="/app/proof" className="u-link rpanel__meta">
          All
        </Link>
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
        <span className="eyebrow">No call yet</span>
        <span className="mono t3 rpanel__meta">{sits.length}</span>
      </header>
      <ul className="sitlist">
        {sits.map((i) => (
          <li key={i.symbol}>
            <Link to={`/app/i/${i.symbol}`} className="sitlist__item">
              <span className="sitlist__top">
                <b className="mono">{i.symbol}</b>
                <VerdictTag s={i.signal} />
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
            Press <b>Track</b> on any active card to add its risk here. Capital × risk % × tracked active signals.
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
                      ? "0 · stop at breakeven"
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
          Per-trade risk sized from stop distance ({items[0] ? `e.g. ${items[0].inst.symbol} risks ${riskPerUnit(items[0].inst.signal as never).toFixed(2)} per unit` : "see any instrument's sizer"}).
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
          <NAState title="Status unavailable" reason="Couldn't check the latest status. Prices and calls above are from the last refresh." />
        ) : (
          <>
            <p className="cadence__main">
              Calls checked
              <span className="mono t2"> {mins === null ? (h.data ? "not yet" : "…") : mins === 0 ? "just now" : `${mins} min ago`}</span>
            </p>
            <p className="cadence__meta mono t3">
              <Link to="/app/proof" className="u-link">
                Verify the ledger
              </Link>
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
