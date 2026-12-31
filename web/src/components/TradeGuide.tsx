// The line above the chart: what the prices drawn on it mean, how far away each one is, and a way to mark your own.
import { Link } from "react-router-dom";
import { Crosshair, X } from "lucide-react";
import { planOf, type Shape } from "../chart/scale";
import { fmtLevel, fmtSignedPct } from "../engine/format";
import { useTick } from "../engine/live";
import { isTrade, type Instrument, type LiveStatus } from "../engine/types";
import { entryMid } from "../engine/universe";
import { MEANING, SAFE, sideFull } from "../engine/words";
import { withValues } from "./trading";

export function TradeGuide({ inst, status, plan, drawing, mark, remove }: { inst: Instrument; status: LiveStatus; plan: Shape | undefined; drawing: boolean; mark: () => void; remove: (id: string) => void }) {
  const now = useTick(inst.symbol).price;
  const s = inst.signal;
  const open = isTrade(s) && status !== "sit_out" ? s : null;
  const away = (v: number) => (now > 0 ? <small>{Math.abs(v / now - 1) < 0.0005 ? "at the price now" : `${fmtSignedPct((v / now - 1) * 100, 1)} from here`}</small> : null);
  const mine = plan && planOf(plan);
  const zone = open && now >= open.entryLow && now <= open.entryHigh;
  return (
    <div className="tg">
      {open ? (
        <dl className="tg__row mono" title={MEANING}>
          <div className="is-entry">
            <dt>{sideFull(open.direction)}</dt>
            <dd>
              {fmtLevel(inst, open.entryLow)}–{fmtLevel(inst, open.entryHigh)} {status === "t1_hit" ? <small>entry is over</small> : zone ? <small>price is in it now</small> : away(now > open.entryHigh ? open.entryHigh : open.entryLow)}
            </dd>
          </div>
          <div className="is-safe">
            <dt>{SAFE}</dt>
            <dd>
              {fmtLevel(inst, status === "t1_hit" ? entryMid(open) : open.stop)} {away(status === "t1_hit" ? entryMid(open) : open.stop)}
            </dd>
          </div>
          {([open.target1, open.target2] as const).map((t, i) => (
            <div key={i} className="is-goal">
              <dt>Target {i + 1}</dt>
              <dd>
                {fmtLevel(inst, t)} {i === 0 && status === "t1_hit" ? <small>reached</small> : away(t)}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        !mine && (
          <p className="tg__none">
            <span>
              <b>No open consideration on {inst.symbol}.</b> When there is one, its Pick (buy) or Drop (sell), Safe (stop-loss) and targets are drawn here.
            </span>
            <button type="button" className="btn btn--sm" aria-pressed={drawing} onClick={mark}>
              <Crosshair size={14} aria-hidden="true" /> {drawing ? "Cancel" : "Mark my own"}
            </button>
          </p>
        )
      )}
      {mine && (
        <div className="tg__mine">
          <p>
            <b>My plan: {sideFull(mine.side)}</b> at <span className="mono">{fmtLevel(inst, mine.entry)}</span>, Safe (stop-loss) at <span className="mono">{fmtLevel(inst, mine.safe)}</span>. That risks{" "}
            <b className="mono">{((mine.risk / mine.entry) * 100).toFixed(1)}%</b> of the price. <span className="t3">Only on this device.</span>
          </p>
          <span className="tg__acts">
            <Link className="btn btn--sm btn--primary" to={withValues("/app/size", { symbol: inst.symbol, kind: inst.assetClass === "index" ? "future" : "share", entry: mine.entry.toFixed(2), stop: mine.safe.toFixed(2), target: mine.goal.toFixed(2) })}>
              How much to trade
            </Link>
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Remove my plan" title="Remove my plan" onClick={() => remove(plan!.id)}>
              <X size={15} />
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
