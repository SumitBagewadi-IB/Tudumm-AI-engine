// Brokerage and taxes on one round trip, and the price where they are paid back.
import { useState } from "react";
import { usePageTitle } from "../../components/hooks";
import { Field, TradeTabs } from "../../components/trading";
import { arrow, fmtMoney, fmtNum, upDown } from "../../engine/format";
import { breakEven, chargesOf, RATES_CHECKED, usualBrokerage, type Way } from "../../engine/charges";
import { amount } from "../../engine/size";

const WAYS: [Way, string][] = [["delivery", "Shares, kept"], ["intraday", "Shares, same day"], ["future", "Futures"], ["option", "Options"]];
const rs = (v: number) => fmtMoney(v, 2);

export default function Charges() {
  usePageTitle("/app/charges");
  const [way, setWay] = useState<Way>("delivery");
  const [qty, setQty] = useState("");
  const [buy, setBuy] = useState("");
  const [sell, setSell] = useState("");
  const [fee, setFee] = useState(() => String(usualBrokerage("delivery").brokerage));
  const [dp, setDp] = useState(() => String(usualBrokerage("delivery").depository));
  const pick = (w: Way) => {
    setWay(w);
    setFee(String(usualBrokerage(w).brokerage));
    setDp(String(usualBrokerage(w).depository));
  };
  const v = { qty: amount(qty), buy: amount(buy), sell: amount(sell), fee: amount(fee) ?? 0, dp: amount(dp) ?? 0 };
  const bad = (x: number | null, zero = false) => (x !== null && !(zero ? x >= 0 : x > 0) ? (zero ? "Enter a number, zero or more." : "Enter a number above zero.") : null);
  const base = (v.qty ?? 0) > 0 && (v.buy ?? 0) > 0 && v.fee >= 0 && v.dp >= 0 ? { way, qty: v.qty as number, buy: v.buy as number, brokerage: v.fee, depository: v.dp } : null;
  const even = base && breakEven(base);
  const sold = v.sell !== null && v.sell >= 0 && (v.sell > 0 || way === "option") ? v.sell : null;
  const c = base && chargesOf({ ...base, sell: sold ?? base.buy });
  const lines: [string, number][] = c ? [["Brokerage", c.brokerage], ["STT, a government tax", c.stt], ["NSE charges", c.nse], ["Stamp duty", c.stamp], ["GST", c.gst], ["Depository fee", c.depository], ["SEBI fee", c.sebi]] : [];
  return (
    <div className="tr">
      <TradeTabs />
      <header className="tr__head">
        <h1 className="serif">What will this trade cost?</h1>
        <p className="t2">Brokerage and taxes come out of every trade, even a losing one. See them before you place it.</p>
      </header>
      <div className="tr__cols">
        <form className="panel tr__form" onSubmit={(e) => e.preventDefault()} aria-label="Your trade">
          <div className="tkinds tkinds--wrap" role="group" aria-label="What you're trading">
            {WAYS.map(([w, label]) => (
              <button key={w} type="button" aria-pressed={way === w} onClick={() => pick(w)}>
                {label}
              </button>
            ))}
          </div>
          <Field label={way === "future" || way === "option" ? "How many units" : "How many shares"} bad={bad(v.qty)} hint={way === "future" || way === "option" ? "Lots × units in one lot" : undefined}>
            <input className="input mono" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
          </Field>
          <div className="tr__two">
            <Field label={way === "option" ? "Option price bought at (₹)" : "Bought at (₹)"} bad={bad(v.buy)}>
              <input className="input mono" inputMode="decimal" value={buy} onChange={(e) => setBuy(e.target.value)} />
            </Field>
            <Field label={way === "option" ? "Option price sold at (₹)" : "Sold at (₹)"} bad={bad(v.sell, way === "option")} hint="Leave empty to see the break-even price">
              <input className="input mono" inputMode="decimal" value={sell} onChange={(e) => setSell(e.target.value)} />
            </Field>
          </div>
          <div className="tr__two">
            <Field label="Brokerage for each order (₹)" bad={bad(v.fee, true)} hint={way === "delivery" ? "Many low-cost brokers charge nothing here" : "₹20 is common. Your broker may differ"}>
              <input className="input mono" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
            </Field>
            {way === "delivery" && (
              <Field label="Depository fee when you sell (₹)" bad={bad(v.dp, true)} hint="Once per stock per day, with GST">
                <input className="input mono" inputMode="decimal" value={dp} onChange={(e) => setDp(e.target.value)} />
              </Field>
            )}
          </div>
        </form>
        <section className="panel tr__out" aria-live="polite" aria-label="Result">
          {!c || even === null ? (
            <p className="tr__wait t2">Enter how many and the price you buy at.</p>
          ) : (
            <>
              <p className="tr__big">
                <span className="eyebrow">{sold === null ? "Charges, if you sell at the same price" : "Total charges"}</span>
                <b className="mono">{rs(c.total)}</b>
              </p>
              {sold !== null && (
                <dl className="tr__nums mono">
                  <div>
                    <dt>Before charges</dt>
                    <dd className={upDown(c.gross)}>
                      {arrow(c.gross)} {rs(Math.abs(c.gross))}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <b>You {c.net >= 0 ? "keep" : "lose"}</b>
                    </dt>
                    <dd className={upDown(c.net)}>
                      {arrow(c.net)} {rs(Math.abs(c.net))}
                    </dd>
                  </div>
                </dl>
              )}
              <p>
                You break even at <b className="mono">₹{fmtNum(even, 2)}</b>, {fmtNum((even / (v.buy as number) - 1) * 100, 2)}% above your price.
              </p>
              {sold !== null && c.gross > 0 && c.net < 0 && <p className="c-short">The price moved your way, but the charges took more than you made.</p>}
              <dl className="tr__nums tr__nums--small mono">
                {lines
                  .filter(([, x]) => x > 0)
                  .map(([k, x]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{rs(x)}</dd>
                    </div>
                  ))}
              </dl>
            </>
          )}
          <p className="t3 tr__fine">
            An estimate for NSE, with rates checked on {new Date(RATES_CHECKED).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}. Brokers round some amounts, so your contract note can differ by a few rupees. Income tax on profits isn't included.
            {way === "option" && " An option held to expiry and settled is taxed on a different base."}
          </p>
        </section>
      </div>
    </div>
  );
}
