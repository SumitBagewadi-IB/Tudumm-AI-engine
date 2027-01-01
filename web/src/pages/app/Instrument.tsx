import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Bookmark, BookmarkCheck, ChevronRight, Columns3, Star } from "lucide-react";
import { LayerEvidence } from "../../components/Evidence";
import { Strikes, useLot } from "../../components/Strikes";
import { CopyOrder, SignalCard, regimeLabel } from "../../components/SignalCard";
import { ConfluenceMeter, DirectionPill, LevelsRow, LivePrice, StatusPill, TradeMap } from "../../components/signal";
import { SessionChip, toast } from "../../components/ui";
import { useCountUp, useDocumentTitle } from "../../components/hooks";
import { LAYER_LABEL, LAYER_ORDER, agreement, entryMid, getInstrument, instruments, rAt, riskPerUnit } from "../../engine/universe";
import type { Instrument as Inst, LayerId, TradeSignal } from "../../engine/types";
import { isTrade } from "../../engine/types";
import { useLiveStatus, useTick } from "../../engine/live";
import { trackingStore, toggleIn, useProfile, useStore, watchlistStore, type Persona } from "../../engine/profile";
import { fmtMoney, fmtPrice, fmtR, fmtSignedPct, MINUS, arrow, upDown } from "../../engine/format";
import { layerTone } from "../../engine/evidence";
import { useDataset } from "../../engine/universe";
import { useData } from "../../components/DataProvider";
import { EngineTag, FreshnessBadge, LiveUnavailable, NAState, SourceLine } from "../../components/badges";
import { closeness, verdict } from "../../engine/readiness";
import { mood } from "../../engine/mood";
import { MoodRing, MoodTag } from "../../components/Mood";
import { WhatItNeeds } from "../../components/Readiness";
import { BothSides, MoodHistory } from "../../components/MoodStory";
import { AlertsPanel } from "../../components/AlertsPanel";
import { ChartPanel } from "../../components/ChartPanel";
import { ShareButton } from "../../components/share";
import { withValues } from "../../components/trading";
import { sizeOf } from "../../engine/size";
import { instrumentItem } from "../../components/shareItems";
import { track } from "../../api/events";
import { toggleTracking } from "../../components/callAlerts";
import { instrumentTitle } from "../../../../worker/src/lib/pages";

const PERSONA_TAB: Record<Persona, LayerId> = { scalper: "flow", swing: "price", options: "derivatives", investor: "fundamentals" };

export default function Instrument() {
  const { symbol } = useParams();
  useDataset();
  const data = useData();
  const inst = getInstrument(symbol);
  useDocumentTitle(inst ? instrumentTitle(inst.symbol, inst.name) : "Unknown symbol · Tudumm");
  if (!inst && data.phase !== "ready") return <LiveUnavailable />;
  if (!inst) {
    const u = data.unavailable.find((x) => x.symbol === symbol?.toUpperCase());
    return (
      <div className="inst-na">
        <h1 className="visually-hidden">{symbol?.toUpperCase()}</h1>
        <NAState title={u ? `No live data for ${u.symbol} yet` : `“${symbol}” isn’t covered by Tudumm`} reason={u ? u.reason : "Check the spelling, or search by company name."}>
          <div className="inst-na__act">
            <Link to="/app/segments" className="btn btn--sm">
              Browse all instruments
            </Link>
          </div>
        </NAState>
      </div>
    );
  }
  return <InstrumentView key={inst.symbol} inst={inst} />;
}

function InstrumentView({ inst }: { inst: Inst }) {
  const s = inst.signal;
  const profile = useProfile();
  const status = useLiveStatus(inst.symbol);
  const watch = useStore(watchlistStore);
  const tracked = useStore(trackingStore).includes(inst.symbol);
  const starred = watch.includes(inst.symbol);
  const [tab, setTab] = useState<LayerId>(PERSONA_TAB[profile.persona]);
  const t = useTick(inst.symbol);
  const chg = t.price - inst.prevClose;
  const trade = isTrade(s) && status !== "sit_out";

  useEffect(() => {
    track("instrument_view", { symbol: inst.symbol, live: !!inst.live });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inst.symbol]);
  useEffect(() => {
    track("signal_view", { symbol: inst.symbol, signalId: s.id, status: s.status, live: !!inst.live });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id]);

  return (
    <div className="inst">
      <nav className="crumbs mono" aria-label="Breadcrumb">
        <Link to="/app">Momentum</Link>
        <ChevronRight size={12} aria-hidden="true" />
        <Link to="/app/segments">Segments</Link>
        <ChevronRight size={12} aria-hidden="true" />
        <span aria-current="page">{inst.symbol}</span>
      </nav>

      <header className="ihead">
        <div className="ihead__id">
          <h1 className="ihead__sym mono">{inst.symbol}</h1>
          <p className="ihead__name serif">{inst.name}</p>
          <div className="ihead__chips">
            <span className="chip">{inst.exchange}</span>
            <span className="chip">{inst.assetClass}</span>
            <span className="chip">{regimeLabel(s.regime)}</span>
            <SessionChip />
          </div>
          {inst.live && (
            <div className="ihead__fresh">
              <FreshnessBadge inst={inst} />
            </div>
          )}
        </div>
        <div className="ihead__px">
          <LivePrice inst={inst} className="ihead__live" />
          {inst.live && Number.isFinite(t.price) && <SourceLine source={inst.source} asOf={t.at ? new Date(t.at).toISOString() : inst.asOf} extra={inst.freshness === "realtime" && !inst.stale ? "live" : undefined} />}
          <p className={`ihead__chg mono ${upDown(chg)}`}>
            {Number.isFinite(chg) && (
              <>
                <span aria-hidden="true">{arrow(chg)}</span> {chg >= 0 ? "+" : MINUS}
                {fmtPrice(inst, Math.abs(chg), { currency: false })} ({fmtSignedPct((chg / inst.prevClose) * 100)}){" "}
              </>
            )}
            <span className="t3">{Number.isFinite(chg) ? "vs prev close" : "Prev close"} {fmtPrice(inst, inst.prevClose, { currency: false })}</span>
          </p>
        </div>
        <div className="ihead__act">
          <button
            type="button"
            className={`btn ${starred ? "btn--on" : ""}`}
            aria-pressed={starred}
            onClick={() => {
              toggleIn(watchlistStore, inst.symbol);
              toast(starred ? `${inst.symbol} removed from watchlist` : `${inst.symbol} added to watchlist`);
            }}
          >
            <Star size={15} aria-hidden="true" fill={starred ? "currentColor" : "none"} />
            {starred ? "Watching" : "Watchlist"}
          </button>
          <Link className="btn" to={`/app/compare?s=${encodeURIComponent(inst.symbol)}`}>
            <Columns3 size={15} aria-hidden="true" /> Compare
          </Link>
          <ShareButton className="btn btn--wa" item={() => instrumentItem(inst, t, status, "instrument")} />
          {trade && (
            <button type="button" className={`btn ${tracked ? "btn--on" : ""}`} aria-pressed={tracked} onClick={() => toggleTracking(inst.symbol)}>
              {tracked ? <BookmarkCheck size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />}
              {tracked ? "Tracking risk" : "Track risk"}
            </button>
          )}
        </div>
      </header>

      <div className="inst__cols">
        <div className="inst__left">
        <ChartPanel inst={inst} status={status} />
        <div className="panel o-3">
          <Strikes inst={inst} each={3} from="instrument" />
        </div>
        <div className="stories o-3">
          <BothSides inst={inst} />
          <MoodHistory symbol={inst.symbol} />
        </div>
        <section className="panel evidence o-3" aria-label="Evidence by layer">
          <div className="etabs" role="tablist" aria-label="Five layers">
            {LAYER_ORDER.map((l) => {
              const v = s.layers[l];
              const tone = layerTone(v);
              return (
                <button key={l} type="button" role="tab" aria-selected={tab === l} className={`etab etab--${tone.cls}`} onClick={() => setTab(l)}>
                  <span className="etab__lab">{LAYER_LABEL[l]}</span>
                  <span className="etab__score mono">{v === null ? "N/A" : v > 0 ? `+${v}` : v < 0 ? `${MINUS}${Math.abs(v)}` : "0"}</span>
                </button>
              );
            })}
          </div>
          <div className="evidence__body" role="tabpanel">
            <LayerEvidence inst={inst} layer={tab} />
          </div>
        </section>
        </div>
        <div className="inst__right">
          <div className="inst__signal o-2">
          {!trade ? (
            <>
              <SignalCard inst={inst} linkTo={null} />
              {!trade && (
                <WhatItNeeds inst={inst} />
              )}
            </>
          ) : (
            <SignalPanel inst={inst} s={s as TradeSignal} />
          )}
          </div>
          <div className="o-4 inst__side">
            <AlertsPanel inst={inst} />
            <AnalystNote inst={inst} />
            <Related inst={inst} />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- signal panel ---------------- */
function SignalPanel({ inst, s }: { inst: Inst; s: TradeSignal }) {
  const status = useLiveStatus(inst.symbol);
  const t = useTick(inst.symbol);
  const conf = useCountUp(Math.round(s.confidence * 100), "mount", 900, 150);
  const r = rAt(s, t.price);
  const filled = status === "active" || status === "t1_hit";
  return (
    <section className="panel spanel" aria-label="Consideration">
      <div className="spanel__top">
        <div className="sc__pills">
          <DirectionPill direction={s.direction} size="lg" />
          <StatusPill status={status} />
        </div>
        <div className="sc__conf">
          <span className="sc__conf-num mono spanel__conf">{Math.round(conf)}%</span>
          <span className="sc__conf-lab">confidence</span>
        </div>
      </div>
      <p className="spanel__meta mono">
        <span>{s.strategy}</span> · <span>{s.timeframe}</span> · <span>{s.style}</span> · <span className="t3">#{s.id}</span>
      </p>
      {s.live && (
        <p className="spanel__engine">
          <EngineTag /> <span className="t3">Confidence ranks setups; it is not a probability of profit.</span>
        </p>
      )}
      <div className="spanel__live">
        <span className="t3">Now</span> <LivePrice inst={inst} />
        <span className={`mono ${filled ? (r >= 0 ? "c-long" : "c-short") : "t2"}`}>{filled ? `${fmtR(r)} open` : "not filled"}</span>
      </div>
      <TradeMap inst={inst} signal={s} status={status} big />
      <LevelsRow inst={inst} s={s} />
      <SignalReading s={s} />
      <ConfluenceMeter layers={s.layers} showScores />
      {s.invalidation && (
        <p className="sc__inv">
          <span>Invalidated if:</span> {s.invalidation}
        </p>
      )}
      {status !== "t1_hit" && ( // the entry is over and the stop has moved: these prices would be wrong to order now
        <div className="spanel__copy">
          <CopyOrder inst={inst} s={s} className="btn btn--sm" from="instrument" />
        </div>
      )}
      <PositionSizer inst={inst} s={s} />
    </section>
  );
}

function SignalReading({ s }: { s: TradeSignal }) {
  const m = mood(s);
  return m.side === null ? null : (
    <div className="sc__read">
      <MoodRing m={m} size={60} />
      <div>
        <b className={`mcard__side is-${m.side}`}>{m.label}</b>
        <p>{m.why}</p>
      </div>
    </div>
  );
}

function PositionSizer({ inst, s }: { inst: Inst; s: TradeSignal }) {
  const profile = useProfile();
  const [capital, setCapital] = useState(String(profile.capital));
  const [riskPct, setRiskPct] = useState(String(profile.riskPct));
  useEffect(() => {
    setCapital(String(profile.capital));
    setRiskPct(String(profile.riskPct));
  }, [profile.capital, profile.riskPct]);

  const used = useRef(false);
  useEffect(() => {
    if (used.current) return;
    if (capital === String(profile.capital) && riskPct === String(profile.riskPct)) return;
    used.current = true;
    track("sizer_use", { symbol: inst.symbol });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capital, riskPct]);

  const cap = Number(capital.replace(/[^0-9.]/g, ""));
  const rp = Number(riskPct);
  const valid = cap > 0 && rp > 0 && rp <= 10;
  const budget = valid ? (cap * rp) / 100 : 0;
  const perUnit = riskPerUnit(s);
  const mid = entryMid(s);
  // shares bought outright are held to the capital, as in the calculator
  const sized = sizeOf({ kind: inst.assetClass === "index" ? "future" : "share", capital: cap, riskPct: rp, entry: mid, stop: s.stop, lot: 1 });
  const capped = sized.ok && sized.size.capped;
  const qty = sized.ok ? sized.size.qty : 0;
  const notional = qty * mid;
  const maxLoss = qty * perUnit;
  const r1 = qty * Math.abs(s.target1 - mid);
  const r2 = qty * Math.abs(s.target2 - mid);
  const lev = cap > 0 ? notional / cap : 0;
  const lot = useLot(inst.symbol);
  const unit = inst.assetClass === "index" ? "index units" : "shares";

  return (
    <div className="sizer">
      <div className="sizer__head">
        <p className="eyebrow">Position sizer</p>
        <span className="mono t3">risk-based</span>
      </div>
      <div className="sizer__inputs">
        <label className="field">
          <span>Capital (₹)</span>
          <input className="input mono" inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value)} aria-invalid={!(cap > 0)} />
        </label>
        <label className="field">
          <span>Risk %</span>
          <input className="input mono" inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} aria-invalid={!(rp > 0 && rp <= 10)} />
        </label>
      </div>
      {!valid ? (
        <p className="sizer__warn">Enter capital above zero and a risk between 0 and 10%.</p>
      ) : qty <= 0 ? (
        <p className="sizer__warn">
          {capped
            ? `One share costs more than your capital (${fmtMoney(cap)}).`
            : `Your risk budget (${fmtMoney(budget)}) is smaller than the risk on one ${unit === "shares" ? "share" : "unit"} (${fmtMoney(perUnit)}). Raise capital or risk %, or skip this trade.`}
        </p>
      ) : (
        <dl className="sizer__out mono">
          <div className="is-key">
            <dt>Quantity</dt>
            <dd>
              {qty.toLocaleString("en-IN")} <span className="t3">{unit}</span>
            </dd>
          </div>
          <div>
            <dt>Notional</dt>
            <dd>{fmtMoney(notional)}</dd>
          </div>
          <div>
            <dt>Max loss at the Safe price</dt>
            <dd className="c-short">{fmtMoney(-maxLoss)}</dd>
          </div>
          <div>
            <dt>Reward at T1</dt>
            <dd className="c-long">+{fmtMoney(r1)}</dd>
          </div>
          <div>
            <dt>Reward at T2</dt>
            <dd className="c-long">+{fmtMoney(r2)}</dd>
          </div>
          <div>
            <dt>Risk per unit</dt>
            <dd>{fmtMoney(perUnit, 2)}</dd>
          </div>
        </dl>
      )}
      <p className="sizer__fine">
        Risk budget {fmtMoney(budget)}. Sized from entry mid {fmtPrice(inst, mid, { currency: false })} to stop.
        {capped && qty > 0 && " Your capital sets the limit; your risk alone would allow more."}
        {lev > 1 && valid && qty > 0 && ` Notional is ${lev.toFixed(1)}× capital, so this needs margin or leverage.`}
      </p>
      {lot !== null && (
        <p className="sizer__fine sizer__fine--note">
          One futures lot is {lot.toLocaleString("en-IN")} {unit} and risks {fmtMoney(lot * perUnit)} at the Safe price.
          {valid && (lot * perUnit > budget ? " That is more than your risk budget." : ` Your budget covers ${Math.floor(budget / (lot * perUnit))}.`)}
        </p>
      )}
      <p className="sizer__links">
        <Link className="u-link" to={withValues("/app/size", { symbol: inst.symbol, kind: inst.assetClass === "index" ? "future" : "share", entry: mid.toFixed(2), stop: s.stop, target: s.target1 })}>
          Change the numbers
        </Link>
        <Link className="u-link" to={withValues("/app/journal", { new: 1, symbol: inst.symbol, kind: inst.assetClass === "index" ? "future" : "share", side: s.direction === "LONG" ? "buy" : "sell", qty: inst.assetClass === "index" ? null : qty || null, entry: mid.toFixed(2), stop: s.stop, target: s.target1 })}>
          Write it in my journal
        </Link>
        {inst.assetClass === "equity" && s.direction === "LONG" && (
          <Link className="u-link" to={withValues("/app/practice", { symbol: inst.symbol, qty: qty || null, stop: s.stop, target: s.target1 })}>
            Try it with practice money
          </Link>
        )}
      </p>
    </div>
  );
}

/* ---------------- analyst note ---------------- */
function AnalystNote({ inst }: { inst: Inst }) {
  const s = inst.signal;
  const a = agreement(s.layers);
  const weakest = useMemo(() => {
    let best: { l: LayerId; v: number } | null = null;
    for (const l of LAYER_ORDER) {
      const v = s.layers[l];
      if (v === null) continue;
      if (!best || v < best.v) best = { l, v };
    }
    return best;
  }, [s]);
  const trade = isTrade(s);
  const mind = s.live
    ? trade
      ? `${weakest ? `${LAYER_LABEL[weakest.l]} is the weakest leg (${weakest.v > 0 ? "+" : ""}${weakest.v}). ` : ""}${s.analyst ? "The consideration closes at its Safe price, target 2 or expiry, and the analyst can close it early." : `The rules check again after every close; the Safe price or the condition above closes the consideration, and an entry that never fills expires.`}`
      : `${verdict(s)?.why ?? ""} A consideration needs a clear trend, recent moves that match it, at least three checks agreeing at the close, and an analyst's approval.`
    : trade
    ? `${weakest ? `${LAYER_LABEL[weakest.l]} is the weakest leg (${weakest.v > 0 ? "+" : ""}${weakest.v}); if it turns against the consideration, confidence falls below 55% and Tudumm stands aside. ` : ""}If the entry never fills, the consideration expires.`
    : `At least four of five layers agreeing on one side, with price leaving the ${regimeLabel(s.regime).toLowerCase()} regime on volume. Until then, no consideration.`;
  return (
    <section className="panel note">
      <p className="eyebrow">The why · analyst note</p>
      <p className="note__body serif">{s.thesis}</p>
      <dl className="note__dl">
        {s.invalidation && (
          <div>
            <dt>Invalidated if</dt>
            <dd>{s.invalidation}</dd>
          </div>
        )}
        <div>
          <dt>What would change our mind</dt>
          <dd>{mind}</dd>
        </div>
        {s.analyst && (
          <div>
            <dt>Published by</dt>
            <dd>
              {s.analyst.name}
              {s.analyst.regNo && <span className="mono"> · {s.analyst.regNo}</span>}
              {s.analyst.disclosure && ` · ${s.analyst.disclosure}`}
            </dd>
          </div>
        )}
        <div>
          <dt>Confluence</dt>
          <dd className="mono">
            {a.agree} of {a.applicable} applicable layers agree{a.na ? ` · ${a.na} not applicable` : ""}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function Related({ inst }: { inst: Inst }) {
  // Same kind first (indices with indices), open calls ahead of the rest, then the closest to a call.
  const others = instruments
    .filter((i) => i.symbol !== inst.symbol)
    .map((i) => ({ i, rank: (isTrade(i.signal) ? 20 : 0) + (i.assetClass === inst.assetClass ? 10 : 0) + closeness(i.signal) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 6)
    .map((x) => x.i);
  return (
    <section className="panel related">
      <header className="panel__head">
        <span className="eyebrow">More on NSE</span>
        <Link to="/app/segments" className="u-link mono related__all">
          See all
        </Link>
      </header>
      {others.length === 0 ? (
        <p className="related__empty">
          {inst.symbol} is the only instrument with live data right now. See the{" "}
          <Link className="u-link" to="/app">
            full feed
          </Link>
          .
        </p>
      ) : (
        <ul>
          {others.map((o) => (
            <RelatedRow key={o.symbol} inst={o} />
          ))}
        </ul>
      )}
    </section>
  );
}

function RelatedRow({ inst }: { inst: Inst }) {
  const status = useLiveStatus(inst.symbol);
  const s = inst.signal;
  return (
    <li>
      <Link to={`/app/i/${inst.symbol}`} className="rrow">
        <span className="rrow__sym mono">{inst.symbol}</span>
        <LivePrice inst={inst} className="rrow__px" />
        <span className="rrow__sig">
          {status === "sit_out" || !isTrade(s) ? (
            <MoodTag s={s} />
          ) : (
            <>
              <DirectionPill direction={s.direction} size="sm" />
              <span className="mono c-brand">{Math.round(s.confidence * 100)}%</span>
            </>
          )}
        </span>
      </Link>
    </li>
  );
}
