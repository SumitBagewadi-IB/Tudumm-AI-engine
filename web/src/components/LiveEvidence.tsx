// Live (engine v0) evidence per layer. Every number on this screen comes from the market API;
// when a source has nothing for an instrument we show the API's own reason — never a generated value.
import { useEffect, type ReactNode } from "react";
import { chainFlows, usePushed, watchChain } from "../api/live";
import type { Instrument, LayerId } from "../engine/types";
import { isTrade } from "../engine/types";
import { marketApi, type ContextRes, type DepthRes, type DerivativesRes, type FundamentalsRes } from "../api/market";
import { useAged, useApi } from "../api/useApi";
import { withoutChainPrices, withoutLevels } from "../engine/livePush";
import { errorText } from "../api/client";
import { useTick } from "../engine/live";
import { fmtCompact, fmtLevel, fmtNum, MINUS } from "../engine/format";
import { NAState, SourceLine, fmtAsOf } from "./badges";

const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const signed = (v: number, dp = 2) => `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(dp)}`;

export function LiveLayer({ inst, layer }: { inst: Instrument; layer: LayerId }) {
  const s = inst.signal;
  const score = s.layers[layer];
  const detail = s.layerDetail?.[layer];
  const note = s.layerNotes?.[layer];
  return (
    <>
      {score === null ? (
        <NAState title={s.analyst ? `${s.analyst.name} didn't use this layer` : "This check was left out"} reason={note ?? "There's no data for this check yet."} />
      ) : (
        <div className="ev-engine">
          <p className="eyebrow">{s.analyst ? `${s.analyst.name}'s reading` : "What the check found"}</p>
          <p className="ev-engine__txt">{detail ?? "No explanation is available for this layer."}</p>
          {note && <p className="ev__fine">{note}</p>}
        </div>
      )}
      {layer === "price" && !s.analyst && <PriceLive inst={inst} />}
      {layer === "flow" && <FlowLive inst={inst} />}
      {layer === "derivatives" && <DerivLive inst={inst} />}
      {layer === "fundamentals" && <FundLive inst={inst} />}
      {layer === "context" && <ContextLive inst={inst} />}
    </>
  );
}

function Loading({ what }: { what: string }) {
  return (
    <p className="ev-loading mono t3" role="status">
      Loading {what}…
    </p>
  );
}

function Failed({ err, retry }: { err: unknown; retry: () => void }) {
  return (
    <NAState title="Couldn't load this data" reason={errorText(err)}>
      <button type="button" className="btn btn--sm" onClick={retry}>
        Retry
      </button>
    </NAState>
  );
}

function Block({ title, children, foot }: { title: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="ev__block">
      <p className="eyebrow">{title}</p>
      {children}
      {foot}
    </div>
  );
}

/* ---------------- price & structure ---------------- */
function PriceLive({ inst }: { inst: Instrument }) {
  const s = inst.signal;
  const t = useTick(inst.symbol);
  const tf = isTrade(s) ? s.timeframe : (s as { timeframe?: string }).timeframe;
  return (
    <div className="ev__block">
      <p className="eyebrow">What this check looks at</p>
      <ul className="ev__bullets">
        <li>Whether the 20, 50 and 200-day averages line up, and how far price is from the 50-day one.</li>
        <li>Momentum (RSI and MACD), Supertrend, and any fresh 20-day high or low.</li>
        <li>
          Checked on finished {tf === "1D" || !tf ? "daily" : tf} candles. Last price {fmtLevel(inst, t.price)}
          {inst.asOf && Number.isFinite(t.price) ? ` (as of ${fmtAsOf(inst.asOf, { date: true })})` : ""}.
        </li>
      </ul>
      <SourceLine source={inst.source} asOf={inst.asOf} extra="the chart above uses the same prices" />
    </div>
  );
}

/* ---------------- order flow ---------------- */
function FlowLive({ inst }: { inst: Instrument }) {
  const q = useApi<DepthRes>(`mkt:depth:${inst.symbol}`, () => marketApi.depth(inst.symbol), { staleMs: 120_000 });
  if (q.error && !q.data) return <Failed err={q.error} retry={() => void q.reload()} />;
  if (!q.data) return <Loading what="the order book" />;
  return <NAState title="No order book for this instrument" reason={q.data.reason} />;
}

/* ---------------- derivatives ---------------- */
/** Option prices are up to 40 s old when sent and the edge keeps an answer 5 s: a minute in all. */
const CHAIN_KEEP_MS = 15_000;
function DerivLive({ inst }: { inst: Instrument }) {
  const indexDerivatives = inst.symbol === "NIFTY" || inst.symbol === "BANKNIFTY";
  const api = useApi<DerivativesRes>(`mkt:deriv:${inst.symbol}`, () => marketApi.derivatives(inst.symbol), { refreshMs: indexDerivatives ? 5_000 : 60_000, staleMs: 5_000, pushed: () => chainFlows(inst.symbol) });
  useEffect(() => (indexDerivatives ? watchChain(inst.symbol) : undefined), [indexDerivatives, inst.symbol]);
  const sent = usePushed().chain(inst.symbol);
  const old = useAged(api.at, CHAIN_KEEP_MS);
  const own = old && api.data ? withoutChainPrices(api.data) : api.data;
  const q = { ...api, data: sent && (!own?.available || own.stale || Date.parse(sent.at) > Date.parse(own.asOf ?? "")) ? sent.view : own };
  const t = useTick(inst.symbol);
  if (q.error && !q.data) return <Failed err={q.error} retry={() => void q.reload()} />;
  if (!q.data) return <Loading what="derivatives" />;
  const d = q.data;
  if (!d.available) return <NAState title="No derivatives data" reason={d.reason} />;
  const rows = d.rows ?? [];
  const maxOI = Math.max(1, ...rows.map((r) => Math.max(r.callOI ?? 0, r.putOI ?? 0)));
  const ltp = (v: number | null) => (v === null ? "—" : fmtNum(v, v >= 100 ? 1 : 2));
  const oi = (v: number | null) => (v === null ? "—" : fmtCompact(v));
  const doi = (v: number | null) => (v === null ? <span className="t3">—</span> : <span className={v >= 0 ? "c-long" : "c-short"}>{`${v >= 0 ? "+" : MINUS}${fmtCompact(Math.abs(v))}`}</span>);
  const iv = (v: number | null) => (v === null ? "—" : v.toFixed(1));
  const spot = n(d.spot) ?? t.price;
  const pcr = n(d.pcr);
  const bu = d.buildUp;
  const ext = d as DerivativesRes & { pcrVolume?: number | null; skew?: number | null; lotSize?: number | null; tradeDate?: string | null };
  const oiAvailable = ext.oiAvailable !== false;
  const coverage = ext.quoteCoverage;
  const partialCoverage = !!coverage && coverage.selected !== coverage.listed;
  return (
    <>
      {coverage && (
        <p className="ev__fine">
          Live quotes for {coverage.live} of {coverage.listed} option contracts.{" "}
          {partialCoverage ? "Only strikes near the price are live, so the put/call ratio, max pain and walls aren't shown." : oiAvailable ? "" : "Some open positions are missing, so the figures built on them aren't shown."}
        </p>
      )}
      {ext.futuresMarket && <p className="ev__fine">Nearest future · expires {ext.futuresMarket.expiry} · last {ltp(ext.futuresMarket.price)} · bid {ltp(ext.futuresMarket.bid)} · ask {ltp(ext.futuresMarket.ask)} · open interest {ext.futuresMarket.openInterest === null ? "—" : fmtCompact(ext.futuresMarket.openInterest)}</p>}
      <dl className="stat-grid stat-grid--4 mono ev__stats">
        <div>
          <dt>Put/call ratio</dt>
          <dd>{pcr !== null ? pcr.toFixed(2) : "—"}</dd>
        </div>
        <div>
          <dt>Max pain</dt>
          <dd>{n(d.maxPain) !== null ? fmtLevel(inst, d.maxPain as number) : "—"}</dd>
        </div>
        <div>
          <dt>ATM IV</dt>
          <dd>{n(d.ivAtm) !== null ? `${(d.ivAtm as number).toFixed(1)}%` : "—"}</dd>
        </div>
        <div>
          <dt>IV rank</dt>
          <dd title={n(d.ivRank) === null ? "Needs 20 days of history" : undefined}>{n(d.ivRank) !== null ? Math.round(d.ivRank as number) : "building"}</dd>
        </div>
        <div>
          <dt>Put/call (volume)</dt>
          <dd>{n(ext.pcrVolume) !== null ? (ext.pcrVolume as number).toFixed(2) : "—"}</dd>
        </div>
        <div>
          <dt>Put skew</dt>
          <dd>{n(ext.skew) !== null ? `${signed(ext.skew as number, 1)} pts` : "—"}</dd>
        </div>
        <div>
          <dt>Call wall</dt>
          <dd className="c-short">{n(d.callWall) !== null ? fmtLevel(inst, d.callWall as number) : "—"}</dd>
        </div>
        <div>
          <dt>Put wall</dt>
          <dd className="c-long">{n(d.putWall) !== null ? fmtLevel(inst, d.putWall as number) : "—"}</dd>
        </div>
      </dl>
      {pcr !== null && (
        <p className="ev__fine">A put/call ratio above 1 means more puts than calls are open. Tudumm reads that as support, because on NSE most puts are sold by traders who expect prices to hold.</p>
      )}
      <Block
        title={
          <>
            Option chain · expiry {d.expiry ?? "—"}
            {n(d.dte) !== null ? ` (${d.dte}d)` : ""}
            {n(d.step) !== null ? ` · strikes every ${fmtLevel(inst, d.step as number)}` : ""}
          </>
        }
        foot={<SourceLine source={d.source} asOf={d.asOf} extra={ext.tradeDate ? `trading day ${ext.tradeDate}` : undefined} />}
      >
        {rows.length === 0 ? (
          <p className="t2">No strikes to show yet.</p>
        ) : (
          <div className="scroll-x ochain-wrap">
            <table className="ochain mono">
              <thead>
                <tr>
                  <th className="r">Call OI</th>
                  <th className="r">ΔOI</th>
                  <th className="r">IV</th>
                  <th className="r">LTP</th>
                  <th className="ochain__k">Strike</th>
                  <th>LTP</th>
                  <th>IV</th>
                  <th>ΔOI</th>
                  <th>Put OI</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const atm = r.strike === d.atm;
                  const itmCall = r.strike < spot;
                  return (
                    <tr key={r.strike} className={atm ? "is-atm" : ""}>
                      <td className={`ochain__oi ochain__oi--call r ${itmCall ? "is-itm" : ""}`}>
                        <i style={{ width: `${((oiAvailable ? r.callOI ?? 0 : 0) / maxOI) * 100}%` }} />
                        <span>{oiAvailable ? oi(r.callOI) : "—"}</span>
                      </td>
                      <td className="r">{doi(r.callDOI)}</td>
                      <td className="r t2">{iv(r.callIV)}</td>
                      <td className="r">{ltp(r.callLTP)}</td>
                      <td className="ochain__k">
                        {fmtLevel(inst, r.strike)}
                        {atm && <span className="ochain__atm">ATM</span>}
                      </td>
                      <td>{ltp(r.putLTP)}</td>
                      <td className="t2">{iv(r.putIV)}</td>
                      <td>{doi(r.putDOI)}</td>
                      <td className={`ochain__oi ochain__oi--put ${r.strike > spot ? "is-itm" : ""}`}>
                        <i style={{ width: `${((oiAvailable ? r.putOI ?? 0 : 0) / maxOI) * 100}%` }} />
                        <span>{oiAvailable ? oi(r.putOI) : "—"}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {(d.lotNote || d.notes?.length) && (
          <p className="ev__fine">
            {[d.lotNote, ...(d.notes ?? [])].filter(Boolean).join(" ")} {d.source === "nse-archives" ? "Implied volatility (IV) is worked out from closing option prices." : ""}
          </p>
        )}
      </Block>
      {bu && <BuildUp bu={bu} />}
    </>
  );
}

function BuildUp({ bu }: { bu: NonNullable<DerivativesRes["buildUp"]> }) {
  const cls = /long_buildup|short_covering/.test(bu.class) ? "c-long" : /short_buildup|long_unwinding/.test(bu.class) ? "c-short" : "";
  return (
    <Block title="Open-interest build-up">
      <p className={`ev-bu ${cls}`}>
        <b>{bu.label ?? bu.class.replace(/_/g, " ")}</b>
        <span className="mono t2">
          {" "}
          price {n(bu.priceChangePct) !== null ? `${signed(bu.priceChangePct as number)}%` : "—"} · OI {n(bu.oiChangePct) !== null ? `${signed(bu.oiChangePct as number)}%` : "—"}
        </span>
      </p>
      {bu.explanation && <p className="t2">{bu.explanation}</p>}
      {bu.basis && <p className="ev__fine">Basis: {bu.basis}</p>}
    </Block>
  );
}

/* ---------------- fundamentals ---------------- */
function fmtMetric(v: number | string | null, unit: string | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  switch (unit) {
    case "INR":
      return `₹${Math.abs(v) >= 1e4 ? fmtCompact(v, 2) : v.toFixed(2)}`;
    case "%":
      return `${v.toFixed(1)}%`;
    case "x":
      return `${v.toFixed(v >= 100 ? 0 : 1)}×`;
    case "pctl":
      return `${Math.round(v)}th pctl`;
    case "shares":
      return fmtCompact(v, 2);
    default:
      return Math.abs(v) >= 1e4 ? fmtCompact(v, 2) : String(Math.round(v * 100) / 100);
  }
}

function FundLive({ inst }: { inst: Instrument }) {
  const q = useApi<FundamentalsRes>(`mkt:fund:${inst.symbol}`, () => marketApi.fundamentals(inst.symbol), { staleMs: 120_000 });
  if (q.error && !q.data) return <Failed err={q.error} retry={() => void q.reload()} />;
  if (!q.data) return <Loading what="fundamentals" />;
  const d = q.data as FundamentalsRes & { kind?: string; basis?: string; periodEnd?: string; filed?: string; form?: string; entity?: string; note?: string | null };
  if (!d.available || !d.metrics?.length) return <NAState title="No fundamentals" reason={d.reason ?? "Tudumm doesn't have company financials for this one yet."} />;
  return (
    <Block
      title={
        <>
          {d.kind === "index" ? "Index valuation" : `${d.entity ?? inst.name} · ${d.basis ?? "TTM"}`}
          {d.form ? ` · ${d.form}` : ""}
          {d.periodEnd ? ` · period to ${d.periodEnd}` : ""}
        </>
      }
      foot={<SourceLine source={d.source} asOf={d.asOf} extra={d.filed ? `filed ${d.filed}` : undefined} />}
    >
      <dl className="stat-grid mono fund-grid">
        {d.metrics.map((m) => (
          <div key={m.key}>
            <dt>{m.label}</dt>
            <dd className={typeof m.value === "number" && /Growth|growth/.test(m.label) ? (m.value >= 0 ? "c-long" : "c-short") : ""}>{fmtMetric(m.value, m.unit)}</dd>
          </div>
        ))}
      </dl>
      {d.note && <p className="ev__fine">{d.note}</p>}
    </Block>
  );
}

/* ---------------- context ---------------- */
/** India VIX is up to 30 s old when sent and the edge keeps an answer 5 s: a minute in all. */
const LEVEL_KEEP_MS = 25_000;
function ContextLive({ inst }: { inst: Instrument }) {
  const q = useApi<ContextRes>(`mkt:ctx:${inst.symbol}`, () => marketApi.context(inst.symbol), { refreshMs: 20_000, staleMs: 10_000 });
  const old = useAged(q.at, LEVEL_KEEP_MS);
  if (q.error && !q.data) return <Failed err={q.error} retry={() => void q.reload()} />;
  if (!q.data) return <Loading what="context" />;
  const d = old ? withoutLevels(q.data) : q.data;
  if (!d.available || !d.items?.length) return <NAState title="No context reading" reason={d.reason ?? "There's no market-mood data for this one yet."} />;
  return (
    <Block title="Context & sentiment" foot={<SourceLine source={d.source} asOf={d.asOf} />}>
      <ul className="ctx-list">
        {d.items.map((it, i) => (
          <li key={i}>
            <span className="ctx-list__lab">{it.label}</span>
            <span className="ctx-list__val mono">{typeof it.value === "number" ? (Number.isInteger(it.value) ? it.value : it.value.toFixed(2)) : (it.value ?? "—")}</span>
            {it.note && <span className="ctx-list__note">{it.note}</span>}
          </li>
        ))}
      </ul>
    </Block>
  );
}
