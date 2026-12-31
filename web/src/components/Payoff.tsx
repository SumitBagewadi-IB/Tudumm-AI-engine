// What a bought option is worth at expiry, for one lot. The most that can be lost comes first.
import { fmtMoney, fmtNum } from "../engine/format";
import { useTick } from "../engine/live";
import { atExpiry, payoffRange } from "../engine/payoff";

const W = 320;
const H = 132;
const PAD = 8;
export function Payoff({ side, strike, price, lot, symbol }: { side: "call" | "put"; strike: number; price: number; lot: number; symbol: string }) {
  const now = useTick(symbol).price;
  const known = Number.isFinite(now) && now > 0;
  const [lo, hi] = payoffRange(strike, price, known ? now : strike);
  const even = side === "call" ? strike + price : strike - price;
  const at = (x: number) => atExpiry(side, strike, price, lot, x);
  const top = Math.max(at(lo), at(hi), price * lot * 0.6);
  const x = (v: number) => PAD + ((v - lo) / (hi - lo)) * (W - 2 * PAD);
  const y = (v: number) => PAD + ((top - v) / (top + price * lot)) * (H - 2 * PAD);
  const pts = [lo, strike, hi].map((v) => `${x(v).toFixed(1)},${y(at(v)).toFixed(1)}`);
  const zero = y(0);
  // the area between the line and zero, split where they cross
  const e = `${x(even).toFixed(1)},${zero.toFixed(1)}`;
  const k = `${x(strike).toFixed(1)},${y(-price * lot).toFixed(1)}`;
  const edge = (v: number, w: number) => `${x(v).toFixed(1)},${w.toFixed(1)}`;
  const loss = side === "call" ? `${edge(lo, zero)} ${edge(lo, y(at(lo)))} ${k} ${e}` : `${e} ${k} ${edge(hi, y(at(hi)))} ${edge(hi, zero)}`;
  const gain = side === "call" ? `${e} ${edge(hi, y(at(hi)))} ${edge(hi, zero)}` : `${edge(lo, zero)} ${edge(lo, y(at(lo)))} ${e}`;
  return (
    <figure className="payoff">
      <figcaption>
        Lose at most <b className="c-short">{fmtMoney(price * lot, 0)}</b> if {symbol} ends {side === "call" ? "at or below" : "at or above"} {fmtNum(strike, strike % 1 ? 2 : 0)}. Gain only {side === "call" ? "above" : "below"} {fmtNum(even, 2)}.
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`At expiry one lot loses ${fmtMoney(price * lot, 0)} at worst and gains ${side === "call" ? "above" : "below"} ${fmtNum(even, 2)}.`}>
        <polygon className="payoff__loss" points={loss} />
        <polygon className="payoff__gain" points={gain} />
        <line className="payoff__zero" x1={PAD} x2={W - PAD} y1={zero} y2={zero} />
        {known && <line className="payoff__now" x1={x(now)} x2={x(now)} y1={PAD} y2={H - PAD} />}
        <polyline className="payoff__line" points={pts.join(" ")} />
        <circle className="payoff__even" cx={x(even)} cy={zero} r="4" />
      </svg>
      <div className="payoff__axis mono" aria-hidden="true">
        <span>{fmtNum(lo, 0)}</span>
        <span>{fmtNum(hi, 0)}</span>
      </div>
      {known && (
        <p className="t2">
          <i className="payoff__key" aria-hidden="true" /> {symbol} is at {fmtNum(now, 2)}. If it ends there at expiry, one lot {at(now) >= 0 ? "makes" : "loses"} <b className={at(now) >= 0 ? "c-long" : "c-short"}>{fmtMoney(Math.abs(at(now)), 0)}</b>.
        </p>
      )}
    </figure>
  );
}
