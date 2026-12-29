import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowUp } from "lucide-react";
import { regimeLabel } from "../../components/SignalCard";
import { SessionChip } from "../../components/ui";
import { useDocumentTitle } from "../../components/hooks";
import { instruments } from "../../engine/universe";
import type { Instrument, LiveStatus, Regime } from "../../engine/types";
import { isTrade } from "../../engine/types";
import { useAllTicks, useStatuses, type Tick } from "../../engine/live";
import { fmtNum, fmtPrice, fmtSignedPct } from "../../engine/format";
import { useDataset } from "../../engine/universe";
import { useData } from "../../components/DataProvider";
import { ShareButton } from "../../components/share";
import { futureItem, instrumentItem } from "../../components/shareItems";
import { VerdictTag } from "../../components/Readiness";
import { FreshnessBadge, LiveUnavailable, fmtAsOf } from "../../components/badges";
import { useApi } from "../../api/useApi";
import { marketApi, type FnoRow, type FuturePrices } from "../../api/market";

const SEGMENTS = [
  { id: "stocks", label: "Stocks", where: "on NSE.", note: "Calls and prices for each stock. Every price shows whether it is real-time or end of day." },
  { id: "fno", label: "Futures & Options", where: "with futures and options.", note: "Indices and stocks that trade in F&O, with the nearest expiry's futures and options data." },
  { id: "commodity", label: "Commodity", where: "on MCX.", note: "Futures prices with their expiry date. The trend compares the price with its own 20-day average. Tudumm doesn't make calls on commodities yet." },
  { id: "currency", label: "Currency", where: "on NSE.", note: "Futures prices with their expiry date. The trend compares the price with its own 20-day average. Tudumm doesn't make calls on currencies yet." },
] as const;
type SegmentId = (typeof SEGMENTS)[number]["id"];
type View = "heatmap" | "table";
type SortKey = "symbol" | "chg" | "conf";

function chgOf(inst: Instrument, ticks: Record<string, Tick>) {
  const p = ticks[inst.symbol]?.price ?? inst.price;
  return ((p - inst.prevClose) / inst.prevClose) * 100;
}
function heatBg(chg: number): string {
  const a = Math.min(1, Math.abs(chg) / 2.2);
  return chg >= 0 ? `rgba(61, 214, 140, ${0.06 + a * 0.42})` : `rgba(255, 92, 77, ${0.06 + a * 0.42})`;
}

export default function Segments() {
  useDocumentTitle("Segments · Tudumm");
  useDataset();
  const data = useData();
  const [params, setParams] = useSearchParams();
  const seg = SEGMENTS.find((x) => x.id === params.get("segment")) ?? SEGMENTS[0];
  const [view, setView] = useState<View>("heatmap");
  const ticks = useAllTicks();
  const statuses = useStatuses();
  const more = useApi("market:segments", marketApi.segments, { refreshMs: 15_000 });
  const pick = (id: SegmentId) => setParams(id === "stocks" ? {} : { segment: id }, { replace: true });

  const calls = seg.id === "stocks" || seg.id === "fno";
  const list = seg.id === "stocks" ? instruments.filter((i) => i.assetClass !== "index") : instruments;
  const prices = seg.id === "commodity" ? more.data?.commodity : seg.id === "currency" ? more.data?.currency : undefined;
  const count = calls ? list.length : (prices?.items.length ?? 0);
  const noun = seg.id === "stocks" ? "stocks" : seg.id === "fno" ? "instruments" : seg.id === "commodity" ? "commodities" : "currency pairs";
  const missing = data.unavailable;
  return (
    <div className="mkp">
      <header className="phead">
        <div>
          <p className="eyebrow phead__eyebrow">Segments</p>
          <h1 className="phead__title serif">
            {count > 0 ? `${count} ${noun} ` : `${seg.label} `}
            <em>{seg.where}</em>
          </h1>
          <p className="phead__note">{seg.note}</p>
        </div>
        <div className="mkp__tools">
          {calls && (
            <div className="seg" role="group" aria-label="View">
              <button type="button" aria-pressed={view === "heatmap"} onClick={() => setView("heatmap")}>
                Heatmap
              </button>
              <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>
                Table
              </button>
            </div>
          )}
          <div className="heat-legend mono" aria-label="Colour scale: change versus previous close">
            <span>{"−2%"}</span>
            <i />
            <span>+2%</span>
          </div>
        </div>
      </header>
      <nav className="segtabs" aria-label="Segments">
        {SEGMENTS.map((x) => (
          <button key={x.id} type="button" aria-current={x.id === seg.id ? "page" : undefined} onClick={() => pick(x.id)}>
            {x.label}
          </button>
        ))}
      </nav>
      {!calls ? (
        <Futures kind={seg.id as "commodity" | "currency"} prices={prices} loading={more.loading} failed={!!more.error && !more.data} retry={more.reload} />
      ) : data.phase !== "ready" ? (
        <LiveUnavailable />
      ) : seg.id === "fno" ? (
        view === "heatmap" ? (
          <Heatmap list={list} ticks={ticks} statuses={statuses} fno={more.data?.fno ?? []} />
        ) : (
          <FnoTable list={list} ticks={ticks} fno={more.data?.fno ?? []} />
        )
      ) : view === "heatmap" ? (
        <Heatmap list={list} ticks={ticks} statuses={statuses} />
      ) : (
        <StockTable list={list} ticks={ticks} statuses={statuses} />
      )}
      {calls &&
        data.phase === "ready" &&
        missing.map((u) => (
          <p key={u.symbol} className="hmap__na">
            <b className="mono">{u.symbol}</b>: {u.reason}
          </p>
        ))}
    </div>
  );
}

const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
const fnoAsOf = (r: FnoRow) => (r.freshness !== "realtime" ? `${day(r.asOf.slice(0, 10))} close` : r.restAsOf ? `${fmtAsOf(r.asOf)}, rest ${day(r.restAsOf.slice(0, 10))} close` : fmtAsOf(r.asOf));
const val = (n: number | null, d: number, unit = "") => (n === null ? "—" : `${fmtNum(n, d)}${unit}`);

/** Commodity and currency futures: prices only, no calls and no detail page. */
function Futures({ kind, prices, loading, failed, retry }: { kind: "commodity" | "currency"; prices: FuturePrices | undefined; loading: boolean; failed: boolean; retry: () => unknown }) {
  const where = kind === "commodity" ? "MCX" : "NSE currency";
  if (!prices?.items.length) {
    return (
      <div className="segempty" role="status">
        {failed ? (
          <>
            <p>These prices couldn't be loaded.</p>
            <button type="button" className="btn btn--sm" onClick={() => void retry()}>
              Try again
            </button>
          </>
        ) : loading ? (
          <p>Loading prices…</p>
        ) : (
          <p>No {where} prices have arrived yet. They appear after the feed's next update.</p>
        )}
      </div>
    );
  }
  const status = prices.live ? "Real-time" : prices.open ? "Prices delayed" : "Market closed";
  return (
    <section className="hmap" aria-label={`${where} futures`}>
      <header className="hmap__head">
        <h2 className="serif">{where} futures</h2>
        <span className={`segstat segstat--${prices.live ? "live" : prices.open ? "late" : "off"}`}>
          <i aria-hidden="true" />
          {status}
          {!prices.live && prices.asOf ? ` · updated ${fmtAsOf(prices.asOf)}` : ""}
        </span>
      </header>
      <div className="hmap__tiles">
        {prices.items.map((x) => {
          const chg = x.changePct;
          return (
            <div key={x.symbol} className="tile tile--still" style={{ background: heatBg(chg ?? 0) }}>
              <span className="tile__top">
                <b className="mono">{x.symbol}</b>
                {chg !== null && (
                  <span className={`mono tile__chg ${chg >= 0 ? "c-long" : "c-short"}`}>
                    {chg >= 0 ? "▲" : "▼"} {fmtSignedPct(chg)}
                  </span>
                )}
              </span>
              <span className="tile__name">
                {x.name} · {day(x.expiry)}
              </span>
              <span className="tile__px mono">
                {x.quote ?? "₹"}
                {fmtNum(x.price, x.decimals)} <small>{x.unit}</small>
              </span>
              {x.trend && (
                <span className={`vtag vtag--${x.trend.dir}`}>
                  <i aria-hidden="true">{x.trend.dir === "up" ? "↗" : x.trend.dir === "down" ? "↘" : "→"}</i>
                  {x.trend.dir === "up" ? "Uptrend" : x.trend.dir === "down" ? "Downtrend" : "Sideways"} · {fmtSignedPct(x.trend.monthPct)} in 20 days
                </span>
              )}
              <dl className="tile__facts">
                <div>
                  <dt>Day high</dt>
                  <dd className="mono">{val(x.dayHigh, x.decimals)}</dd>
                </div>
                <div>
                  <dt>Day low</dt>
                  <dd className="mono">{val(x.dayLow, x.decimals)}</dd>
                </div>
                <div>
                  <dt>Last trade</dt>
                  <dd className="mono">{fmtAsOf(x.asOf)}</dd>
                </div>
              </dl>
              <ShareButton icon item={() => futureItem(x, kind)} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function FnoFacts({ inst, row }: { inst: Instrument; row: FnoRow | undefined }) {
  if (!row || row.expired) return <span className="tile__name">Waiting for the next F&O update</span>;
  return (
    <dl className="tile__facts">
      <div>
        <dt>{row.future ? `${day(row.future.expiry)} future` : "Future"}</dt>
        <dd className="mono">{row.future ? fmtPrice(inst, row.future.price) : "—"}</dd>
      </div>
      <div>
        <dt>Put-call ratio</dt>
        <dd className="mono">{val(row.pcr, 2)}</dd>
      </div>
      <div>
        <dt>Max pain</dt>
        <dd className="mono">{val(row.maxPain, 0)}</dd>
      </div>
      <div>
        <dt>F&O data</dt>
        <dd className="mono">{fnoAsOf(row)}</dd>
      </div>
    </dl>
  );
}

function FnoTable({ list, ticks, fno }: { list: Instrument[]; ticks: Record<string, Tick>; fno: FnoRow[] }) {
  return (
    <div className="panel">
      <div className="scroll-x">
        <table className="dtable mono mtable">
          <thead>
            <tr>
              <th>Symbol</th>
              <th className="r">Price</th>
              <th className="r">Chg %</th>
              <th className="r">Future</th>
              <th>Build-up</th>
              <th className="r">Put-call ratio</th>
              <th className="r">Max pain</th>
              <th className="r">Implied vol</th>
              <th className="r">Lot</th>
              <th>Options expiry</th>
              <th>F&O data</th>
            </tr>
          </thead>
          <tbody>
            {list.map((inst) => {
              const chg = chgOf(inst, ticks);
              const found = fno.find((x) => x.symbol === inst.symbol);
              const r = found && !found.expired ? found : null;
              return (
                <tr key={inst.symbol}>
                  <td>
                    <Link to={`/app/i/${inst.symbol}`} className="mtable__sym">
                      <b>{inst.symbol}</b>
                    </Link>
                  </td>
                  <td className="r">{fmtPrice(inst, ticks[inst.symbol]?.price ?? inst.price)}</td>
                  <td className={`r ${chg >= 0 ? "c-long" : "c-short"}`}>{fmtSignedPct(chg)}</td>
                  <td className="r">{r?.future ? fmtPrice(inst, r.future.price) : "—"}</td>
                  <td>{r?.buildUp ?? "—"}</td>
                  <td className="r">{val(r?.pcr ?? null, 2)}</td>
                  <td className="r">{val(r?.maxPain ?? null, 0)}</td>
                  <td className="r">{val(r?.ivAtm ?? null, 1, "%")}</td>
                  <td className="r">{r?.lotSize ?? "—"}</td>
                  <td>{r ? day(r.expiry) : "—"}</td>
                  <td>{r ? fnoAsOf(r) : "Waiting"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SignalBadge({ inst, status }: { inst: Instrument; status: LiveStatus }) {
  const s = inst.signal;
  if (status === "sit_out" || !isTrade(s)) return <VerdictTag s={s} />;
  return (
    <span className={`sbadge mono sbadge--${s.direction === "LONG" ? "long" : "short"}`}>
      {s.direction === "LONG" ? "▲" : "▼"} {s.direction} <b>{Math.round(s.confidence * 100)}%</b>
    </span>
  );
}

/** The regime most instruments share, or "mixed". */
function marketRegime(list: Instrument[]): Regime | "mixed" {
  const counts = new Map<Regime, number>();
  for (const i of list) counts.set(i.signal.regime, (counts.get(i.signal.regime) ?? 0) + 1);
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["unknown" as const, 0];
  return n > list.length / 2 ? top : "mixed";
}

function Heatmap({ list, ticks, statuses, fno }: { list: Instrument[]; ticks: Record<string, Tick>; statuses: Record<string, LiveStatus>; fno?: FnoRow[] }) {
  const liveN = list.filter((i) => ["active", "pending", "t1_hit"].includes(statuses[i.symbol])).length;
  return (
    <section className="hmap" aria-label={fno ? "Futures and options heatmap" : "Stocks heatmap"}>
      <header className="hmap__head">
        <h2 className="serif">{fno ? "NSE F&O" : "NSE stocks"}</h2>
        <span className="hmap__reg serif">{regimeLabel(marketRegime(list))}</span>
        <span className="mono t3 hmap__n">
          {liveN} open calls · {list.filter((i) => statuses[i.symbol] === "sit_out").length} without a call
        </span>
        <SessionChip />
      </header>
      <div className="hmap__tiles">
        {list.map((inst) => {
          const chg = chgOf(inst, ticks);
          const t = ticks[inst.symbol];
          const row = fno?.find((x) => x.symbol === inst.symbol);
          return (
            <div key={inst.symbol} className="tilebox">
            <Link to={`/app/i/${inst.symbol}`} className="tile" style={{ background: heatBg(chg) }}>
              <span className="tile__top">
                <b className="mono">{inst.symbol}</b>
                <span className={`mono tile__chg ${chg >= 0 ? "c-long" : "c-short"}`}>
                  {chg >= 0 ? "▲" : "▼"} {fmtSignedPct(chg)}
                </span>
              </span>
              <span className="tile__name">{inst.name}</span>
              <span className="tile__px mono">
                {fmtPrice(inst, t?.price ?? inst.price)} <FreshnessBadge inst={inst} compact />
              </span>
              {fno && <FnoFacts inst={inst} row={row} />}
              <SignalBadge inst={inst} status={statuses[inst.symbol]} />
            </Link>
            <ShareButton icon item={() => instrumentItem(inst, t, statuses[inst.symbol], fno ? "fno" : "stocks", row)} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function StockTable({ list, ticks, statuses }: { list: Instrument[]; ticks: Record<string, Tick>; statuses: Record<string, LiveStatus> }) {
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "symbol", dir: 1 });
  const rows = useMemo(() => {
    const conf = (i: Instrument) => (isTrade(i.signal) && statuses[i.symbol] !== "sit_out" ? i.signal.confidence : -1);
    const val = (i: Instrument): number | string =>
      sort.k === "symbol" ? i.symbol : sort.k === "chg" ? chgOf(i, ticks) : conf(i);
    return [...list].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      const c = typeof va === "string" ? va.localeCompare(vb as string) : (va as number) - (vb as number);
      return c * sort.dir;
    });
  }, [list, sort, ticks, statuses]);
  const th = (k: SortKey, label: string, right = false) => (
    <th className={right ? "r" : ""} aria-sort={sort.k === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="th-sort" onClick={() => setSort((s) => ({ k, dir: s.k === k ? ((-s.dir) as 1 | -1) : k === "symbol" ? 1 : -1 }))}>
        {label}
        {sort.k === k && (sort.dir === 1 ? <ArrowUp size={11} aria-hidden="true" /> : <ArrowDown size={11} aria-hidden="true" />)}
      </button>
    </th>
  );
  return (
    <div className="panel">
      <div className="scroll-x">
        <table className="dtable mono mtable">
          <thead>
            <tr>
              {th("symbol", "Symbol")}
              <th className="r">Price</th>
              {th("chg", "Chg %", true)}
              <th>Signal</th>
              {th("conf", "Confidence", true)}
              <th>Regime</th>
              <th>Data</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((inst) => {
              const chg = chgOf(inst, ticks);
              const st = statuses[inst.symbol];
              const s = inst.signal;
              const px = ticks[inst.symbol]?.price ?? inst.price;
              return (
                <tr key={inst.symbol}>
                  <td>
                    <Link to={`/app/i/${inst.symbol}`} className="mtable__sym">
                      <b>{inst.symbol}</b> <span className="t3">{inst.name}</span>
                    </Link>
                  </td>
                  <td className="r">{fmtPrice(inst, px)}</td>
                  <td className={`r ${chg >= 0 ? "c-long" : "c-short"}`}>
                    {chg >= 0 ? "▲" : "▼"} {fmtSignedPct(chg)}
                  </td>
                  <td>
                    <SignalBadge inst={inst} status={st} />
                  </td>
                  <td className="r">{isTrade(s) && st !== "sit_out" ? `${Math.round(s.confidence * 100)}%` : <span className="t3">—</span>}</td>
                  <td className="t2" style={{ fontFamily: "var(--font-ui)" }}>
                    {regimeLabel(s.regime)}
                  </td>
                  <td className="t2" style={{ fontFamily: "var(--font-ui)" }}>
                    <FreshnessBadge inst={inst} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
