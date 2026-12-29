// Commodity and currency futures, shown on Segments and, when picked there, on Signals.
import type { FnoRow, FuturePrices } from "../api/market";
import { fmtNum, fmtSignedPct, arrow, upDown, UPDATING } from "../engine/format";
import { fmtAsOf } from "./badges";
import { ShareButton } from "./share";
import { futureItem } from "./shareItems";

export function heatBg(chg: number): string {
  // no current price: no colour, or the tile would keep the last one
  if (!Number.isFinite(chg)) return "rgba(255, 255, 255, 0.04)";
  const a = Math.min(1, Math.abs(chg) / 2.2);
  return chg >= 0 ? `rgba(61, 214, 140, ${0.06 + a * 0.42})` : `rgba(255, 92, 77, ${0.06 + a * 0.42})`;
}
export const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
/** When an instrument's futures and options figures are from. */
export const fnoAsOf = (r: FnoRow) => (r.freshness !== "realtime" ? `${day(r.asOf.slice(0, 10))} close` : r.restAsOf ? `${fmtAsOf(r.asOf)}, rest ${day(r.restAsOf.slice(0, 10))} close` : fmtAsOf(r.asOf));
export const val = (n: number | null, d: number, unit = "") => (n === null ? "—" : `${fmtNum(n, d)}${unit}`);

/** Commodity and currency futures: prices only, no calls and no detail page. */
export function Futures({ kind, prices, loading, failed, retry }: { kind: "commodity" | "currency"; prices: FuturePrices | undefined; loading: boolean; failed: boolean; retry: () => unknown }) {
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
  const old = prices.open && !prices.live; // never an old price while the market is open
  const status = prices.live ? "Real-time" : old ? "Updating" : "Market closed";
  return (
    <section className="hmap" aria-label={`${where} futures`}>
      <header className="hmap__head">
        <h2 className="serif">{where} futures</h2>
        <span className={`segstat segstat--${prices.live ? "live" : prices.open ? "late" : "off"}`}>
          <i aria-hidden="true" />
          {status}
          {!prices.open && prices.asOf ? ` · updated ${fmtAsOf(prices.asOf)}` : ""}
        </span>
      </header>
      <div className="hmap__tiles">
        {prices.items.map((x) => {
          const chg = old ? null : x.changePct;
          return (
            <div key={x.symbol} className="tile tile--still" style={{ background: heatBg(chg ?? NaN) }}>
              <span className="tile__top">
                <b className="mono">{x.symbol}</b>
                {chg !== null && (
                  <span className={`mono tile__chg ${upDown(chg)}`}>
                    {arrow(chg)} {fmtSignedPct(chg)}
                  </span>
                )}
              </span>
              <span className="tile__name">
                {x.name} · {day(x.expiry)}
              </span>
              <span className="tile__px mono">
                {old ? UPDATING : `${x.quote ?? "₹"}${fmtNum(x.price, x.decimals)}`} <small>{x.unit}</small>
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
                  <dd className="mono">{old ? "—" : val(x.dayHigh, x.decimals)}</dd>
                </div>
                <div>
                  <dt>Day low</dt>
                  <dd className="mono">{old ? "—" : val(x.dayLow, x.decimals)}</dd>
                </div>
                <div>
                  <dt>Last trade</dt>
                  <dd className="mono">{fmtAsOf(x.asOf)}</dd>
                </div>
              </dl>
              {!old && <ShareButton icon item={() => futureItem(x, kind)} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}
