// Commodity and currency futures, shown on Segments and, when picked there, on Signals.
import type { FuturePrices } from "../api/market";
import { fmtNum, fmtSignedPct } from "../engine/format";
import { fmtAsOf } from "./badges";
import { ShareButton } from "./share";
import { futureItem } from "./shareItems";

export function heatBg(chg: number): string {
  const a = Math.min(1, Math.abs(chg) / 2.2);
  return chg >= 0 ? `rgba(61, 214, 140, ${0.06 + a * 0.42})` : `rgba(255, 92, 77, ${0.06 + a * 0.42})`;
}
export const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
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
