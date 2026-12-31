import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Copy } from "lucide-react";
import { track } from "../api/events";
import { liveOptions, useChain } from "../api/chain";
import { marketApi, type StrikeRow } from "../api/market";
import { useApi } from "../api/useApi";
import { useStatuses, useTick } from "../engine/live";
import { fmtMoney, fmtNum, fmtPrice } from "../engine/format";
import { around, dayName, futureName, levelMarks, nearestStrike, oneLot, optionName, rowsOf } from "../engine/order";
import { isTrade, type Instrument } from "../engine/types";
import { fmtAsOf } from "./badges";
import { Payoff } from "./Payoff";
import { withValues } from "./trading";
import { toast } from "./ui";

export async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast("Couldn't copy. Select the text instead.");
  }
}

/** "2027-01-25" → "25 Jan" */
const dayText = (ymd: string) => dayName(ymd).replace(/\B[A-Z]+/g, (x) => x.toLowerCase());

type Side = "call" | "put";
/** Fewer open lots than this and a buyer may struggle to sell again. */
const FEW_LOTS = 50;

/** Units in one lot of its futures and options, if it has them. */
export function useLot(symbol: string): number | null {
  const live = liveOptions(symbol);
  const near = useApi(live ? null : "mkt:strikes", marketApi.strikes, { staleMs: 60_000 });
  const chain = useChain(symbol, live);
  return (live ? chain.data?.lotSize : near.data?.items.find((x) => x.symbol === symbol)?.lotSize) ?? null;
}

/** The strike prices near the current price, with what one lot costs and the name to look for in a broker's app. */
export function Strikes({ inst, future, each = 2, card = false, from }: { inst: Instrument; future?: { price: number; expiry: string } | null; each?: number; /** In a list of cards: every card shows the same parts. */ card?: boolean; from: string }) {
  const live = liveOptions(inst.symbol);
  const [all, setAll] = useState(false);
  const [pick, setPick] = useState<{ strike: number; side: Side } | null>(null);
  const near = useApi(live ? null : "mkt:strikes", marketApi.strikes, { staleMs: 60_000, refreshMs: 10 * 60_000 });
  const t = useTick(inst.symbol);
  const item = near.data?.items.find((x) => x.symbol === inst.symbol);
  // the price has left the few strikes everybody is sent: this one name needs its whole list
  const beyond = !!item?.more && Number.isFinite(t.price) && item.rows.length > 0 && (t.price < item.rows[0]![0] || t.price > item.rows[item.rows.length - 1]![0]);
  const chain = useChain(inst.symbol, live || all || beyond);
  const status = useStatuses()[inst.symbol];
  const call = isTrade(inst.signal) && status !== "sit_out" ? inst.signal : null;

  const d = chain.data?.available && chain.data.rows?.length ? chain.data : undefined;
  const rows: StrikeRow[] = useMemo(() => (d ? rowsOf(d) : (item?.rows ?? [])), [d, item]);
  const expiry = d?.expiry ?? item?.expiry ?? null;
  const lot = d?.lotSize ?? item?.lotSize ?? null;
  const price = Number.isFinite(t.price) ? t.price : (d?.spot ?? NaN);
  const marks = useMemo(() => (call ? levelMarks(rows, call) : new Map<number, string[]>()), [rows, call]);

  if (!rows.length || !expiry || Date.parse(`${expiry}T10:00:00Z`) < Date.now()) {
    if ((live ? chain.loading : near.loading) && !rows.length) return <p className="strikes__note">Loading strike prices…</p>;
    return <p className="strikes__note">{live ? "Strike prices are updating. They return in a moment." : near.error && !near.data ? "Strike prices couldn't load. Trying again." : "Strike prices for the next expiry arrive this evening."}</p>;
  }
  const fut = future ?? d?.futuresMarket ?? null;
  const at = nearestStrike(rows, price) ?? d?.atm ?? null;
  const inside = !Number.isFinite(price) || (price >= rows[0]![0] && price <= rows[rows.length - 1]![0]);
  const shown = all ? rows : around(rows, at ?? rows[rows.length >> 1]![0], each);
  const when = d?.source === "5paisa" ? (d.stale ? "Prices are updating" : `Prices at ${fmtAsOf(d.asOf ?? "", { date: true })}`) : `Prices at the ${dayText(d?.tradeDate ?? item?.tradeDate ?? "")} close`;
  const moving = d?.source === "5paisa"; // a missing price is then one that isn't confirmed, not one without trades
  const none = moving ? "Updating" : "No trades";
  const priced = moving ? `at ${fmtAsOf(d?.asOf ?? "")}` : `at the ${dayText(d?.tradeDate ?? item?.tradeDate ?? "")} close`;
  const days = Math.max(0, Math.round((Date.parse(expiry) - Date.parse(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10))) / 86_400_000));
  const hit = pick && rows.find((r) => r[0] === pick.strike);
  const cell = (r: StrikeRow, side: Side) => {
    const v = side === "call" ? r[1] : r[2];
    const on = pick?.strike === r[0] && pick.side === side;
    return (
      <button
        type="button"
        className={`strikes__px ${on ? "is-on" : ""}`}
        aria-pressed={on}
        aria-label={`${r[0]} ${side}, ${v === null ? none.toLowerCase() : `₹${v}`}`}
        onClick={() => {
          setPick(on ? null : { strike: r[0], side });
          if (!on) track("strike_view", { symbol: inst.symbol, side, from });
        }}
      >
        {v === null ? <span className="t3">{none}</span> : fmtNum(v, 2)}
      </button>
    );
  };
  return (
    <section className="strikes" aria-label={`${inst.symbol} strike prices`}>
      <header className="strikes__head">
        <b>Strike prices</b>
        <span>
          Expire {dayText(expiry)} ({days === 0 ? "today" : days === 1 ? "1 day" : `${days} days`}){lot ? ` · Lot ${lot.toLocaleString("en-IN")}` : ""}
        </span>
      </header>
      {call && !card && (
        <p className="strikes__note">
          {call.direction === "LONG" ? "Tudumm expects a rise. Calls (CE) gain when the price rises." : inst.assetClass === "index" ? "Tudumm expects a fall. Puts (PE) gain when the price falls." : "Tudumm expects a fall. Puts (PE) gain when the price falls. Shares can't be sold short overnight, so holding this needs a put or a future."}
        </p>
      )}
      <table className={`strikes__t mono ${call ? `is-${call.direction === "LONG" ? "call" : "put"}` : ""}`}>
        <thead>
          <tr>
            <th scope="col">Call (CE)</th>
            <th scope="col">Strike</th>
            <th scope="col">Put (PE)</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r[0]} className={r[0] === at && inside ? "is-near" : ""}>
              <td>{cell(r, "call")}</td>
              <th scope="row">
                {r[0].toLocaleString("en-IN")}
                {r[0] === at && inside && <small>Nearest</small>}
                {marks.get(r[0])?.map((m) => <small key={m} className={m === "Safe" ? "c-short" : m === "Pick" || m === "Drop" ? "c-brand" : "c-long"}>{m}</small>)}
              </th>
              <td>{cell(r, "put")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {pick && hit && <Contract moving={moving} oi={d?.oiAvailable !== false} priced={priced} inst={inst} side={pick.side} row={hit} expiry={expiry} lot={lot} from={from} />}
      <p className="strikes__note">
        {when}. {pick ? "" : "Tap a price for its cost and name. "}
        {inst.assetClass === "index" ? "" : "Stock options held to expiry settle in shares, not cash."}
      </p>
      <div className="strikes__foot">
        {(all || item?.more || (d && rows.length > shown.length)) && (
          <button type="button" className="btn btn--sm" aria-expanded={all} onClick={() => setAll((x) => !x)}>
            {all ? "Fewer strikes" : "More strikes"}
          </button>
        )}
        {fut && (
          <button type="button" className="btn btn--sm" title={`Copy ${futureName(inst.symbol, fut.expiry)}, the name to search for in your broker's app`} onClick={() => void copyText(futureName(inst.symbol, fut.expiry), `${futureName(inst.symbol, fut.expiry)} copied`)}>
            <Copy size={13} aria-hidden="true" /> Future {fmtPrice(inst, fut.price)}
          </button>
        )}
      </div>
    </section>
  );
}

function Contract({ moving, oi, priced, inst, side, row, expiry, lot, from }: { moving: boolean; /** Open lots are known. */ oi: boolean; priced: string; inst: Instrument; side: Side; row: StrikeRow; expiry: string; lot: number | null; from: string }) {
  const name = optionName(inst.symbol, expiry, row[0], side);
  const price = side === "call" ? row[1] : row[2];
  const open = side === "call" ? row[3] : row[4];
  const lots = lot && oi ? Math.floor(open / lot) : null;
  const sum = lot && price !== null ? oneLot(side, row[0], price, lot) : null;
  return (
    <div className="strikes__pick" aria-live="polite">
      <div className="strikes__name">
        <b className="mono">{name}</b>
        <button
          type="button"
          className="btn btn--sm btn--primary"
          onClick={() => {
            void copyText(name, "Name copied. Search for it in your broker's app.");
            track("strike_copy", { symbol: inst.symbol, side, from });
          }}
        >
          <Copy size={13} aria-hidden="true" /> Copy name
        </button>
      </div>
      {sum ? (
        <dl>
          <div>
            <dt>One lot {priced}</dt>
            <dd className="mono">{fmtMoney(sum.cost, 0)}</dd>
          </div>
          <div>
            <dt>Most a buyer can lose</dt>
            <dd className="mono">{fmtMoney(sum.cost, 0)}</dd>
          </div>
          <div>
            <dt>Breaks even at expiry</dt>
            <dd className="mono">{`${side === "call" ? "Above" : "Below"} ${fmtNum(sum.even, 2)}`}</dd>
          </div>
        </dl>
      ) : (
        <p>{moving ? "No confirmed price at this moment. It may be back in a few seconds." : "Nobody traded this one, so there is no fair price to show."} Your broker's app has the current offers.</p>
      )}
      {sum && lot && price !== null && <Payoff side={side} strike={row[0]} price={price} lot={lot} symbol={inst.symbol} />}
      {sum && (
        <Link className="u-link" to={withValues("/app/size", { kind: "option", symbol: inst.symbol, contract: name, entry: price, lot })}>
          How many lots can I afford?
        </Link>
      )}
      {lots !== null && lots < FEW_LOTS && <p className="c-short">Only {lots.toLocaleString("en-IN")} {lots === 1 ? "lot is" : "lots are"} open. It may be hard to sell again at a fair price.</p>}
      <p className="t3">{sum ? "Before brokerage and taxes. " : ""}Selling an option can lose far more than its price.</p>
    </div>
  );
}
