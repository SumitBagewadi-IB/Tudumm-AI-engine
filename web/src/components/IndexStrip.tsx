// NIFTY, Bank NIFTY and Sensex in the header, live in market hours and at their close otherwise.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { arrow, fmtNum, fmtSignedPct, UPDATING, upDown } from "../engine/format";
import { useNow, useTick } from "../engine/live";
import { nseSession } from "../engine/sessions";
import { getInstrument, universe, useDataset } from "../engine/universe";

export function IndexStrip() {
  useDataset();
  const open = nseSession(useNow(15_000)).state === "open";
  const loaded = universe.instruments.length > 0;
  const sensex = universe.indices.find((i) => i.symbol === "SENSEX");
  const nifty = useTick("NIFTY").price;
  const shown = Number.isFinite(nifty) && nifty > 0;
  return (
    <div className="idx" role="group" aria-label={open ? "Index prices, live" : "Index prices at the last close"}>
      <Followed symbol="NIFTY" label="NIFTY" open={open} loaded={loaded} />
      <Followed symbol="BANKNIFTY" label="BANK NIFTY" open={open} loaded={loaded} />
      <Item label="SENSEX" price={sensex?.price ?? null} pct={sensex?.changePct ?? null} open={open} loaded={loaded} />
      {shown && <span className="idx__when">{open ? "Live" : "Last close"}</span>}
    </div>
  );
}

function Followed({ symbol, label, open, loaded }: { symbol: string; label: string; open: boolean; loaded: boolean }) {
  const inst = getInstrument(symbol);
  const { price } = useTick(symbol);
  const ok = !!inst && Number.isFinite(price) && price > 0;
  return <Item to={`/app/i/${symbol}`} label={label} price={ok ? price : null} pct={ok && inst.prevClose > 0 ? (price / inst.prevClose - 1) * 100 : null} open={open} loaded={loaded} />;
}

function Item({ label, price, pct, open, loaded, to }: { label: string; price: number | null; pct: number | null; open: boolean; loaded: boolean; to?: string }) {
  // a short tint shows which way the price just moved
  const was = useRef(price);
  const [flash, setFlash] = useState("");
  useEffect(() => {
    const a = was.current;
    was.current = price;
    if (a === null || price === null || a === price) return;
    setFlash(price > a ? "idx__px--up" : "idx__px--down");
    const t = window.setTimeout(() => setFlash(""), 700);
    return () => window.clearTimeout(t);
  }, [price]);
  const body = (
    <>
      <span className="idx__name">{label}</span>
      {price === null ? (
        <span className="idx__none">{loaded && open ? UPDATING : "—"}</span>
      ) : (
        <>
          <span className={`idx__px mono ${flash}`}>{fmtNum(price, 2)}</span>
          {pct !== null && (
            <span className={`idx__chg mono ${upDown(pct)}`}>
              <span className="idx__dir">{arrow(pct)} </span>
              {fmtSignedPct(pct)}
            </span>
          )}
        </>
      )}
    </>
  );
  return to ? (
    <Link to={to} className="idx__item">
      {body}
    </Link>
  ) : (
    <span className="idx__item">{body}</span>
  );
}
