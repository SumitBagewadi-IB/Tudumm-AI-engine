// Every price we follow, rolling across the header: indices, stocks, commodities, then currencies.
import { memo, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { Pause, Play } from "lucide-react";
import type { FuturePrices } from "../api/market";
import { useSegments } from "../api/segments";
import { arrow, fmtNum, fmtSignedPct, UPDATING, upDown } from "../engine/format";
import { useNow, useTick } from "../engine/live";
import { storage } from "../engine/profile";
import { nseSession } from "../engine/sessions";
import type { Instrument } from "../engine/types";
import { universe, useDataset } from "../engine/universe";
import { useReducedMotion } from "./hooks";

/** Below this the header has no room for it, so nothing is asked for either. */
const WIDE = "(min-width: 901px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia(WIDE).matches,
  );
}

export function Ticker() {
  return useWide() ? <Rolling /> : null;
}

const STOPPED = "tudumm.ticker-stopped.v1";
/** Seconds each price takes to pass: slow enough to read. */
const SEC_EACH = 3;

function Rolling() {
  const ds = useDataset();
  const calm = useReducedMotion();
  const [stopped, setStopped] = useState(() => storage.get(STOPPED) === "1");
  const more = useSegments().data;
  const list = universe.instruments;
  if (!list.length) return <div className="ticker" />;
  const still = stopped || calm;
  const n = list.length + universe.indices.length + (more?.commodity.items.length ?? 0) + (more?.currency.items.length ?? 0);
  const run = (copy: boolean) => <Run key={String(copy)} ds={ds} copy={copy} commodity={more?.commodity} currency={more?.currency} />;
  return (
    <div className={`ticker ${still ? "is-still" : ""}`} role="group" aria-label="All prices">
      <div className="ticker__view" tabIndex={still ? 0 : undefined}>
        <div className="ticker__run" style={{ animationDuration: `${n * SEC_EACH}s` }}>
          {run(false)}
          {!still && run(true)}
        </div>
      </div>
      {!calm && (
        <button
          type="button"
          className="ticker__btn"
          aria-label={stopped ? "Roll the prices" : "Stop the rolling prices"}
          title={stopped ? "Roll the prices" : "Stop the rolling prices"}
          onClick={() => {
            storage.set(STOPPED, stopped ? "0" : "1");
            setStopped(!stopped);
          }}
        >
          {stopped ? <Play size={12} /> : <Pause size={12} />}
        </button>
      )}
    </div>
  );
}

const Run = memo(function Run({ copy, commodity, currency }: { ds: unknown; copy: boolean; commodity?: FuturePrices; currency?: FuturePrices }) {
  const list = universe.instruments;
  const open = nseSession(useNow(15_000)).state === "open";
  const followed = new Set(list.map((i) => i.symbol));
  return (
    // the second copy only fills the gap behind the first
    <div className="ticker__set" aria-hidden={copy || undefined} ref={(e) => e?.toggleAttribute("inert", copy)}>
      {list.filter((i) => i.assetClass === "index").map((i) => <Live key={i.symbol} inst={i} />)}
      {universe.indices.filter((i) => !followed.has(i.symbol)).map((i) => <Price key={i.symbol} name={i.symbol} price={i.price ?? null} pct={i.changePct ?? null} digits={2} waiting={open} />)}
      {list.filter((i) => i.assetClass !== "index").map((i) => <Live key={i.symbol} inst={i} />)}
      {[commodity, currency].map((k, at) => k?.items.map((x) => {
        const old = k.open && !k.live; // never an old price while that market is open
        return <Price key={x.symbol} to={`/app/segments?segment=${at ? "currency" : "commodity"}`} name={x.symbol} price={old ? null : x.price} pct={old ? null : x.changePct} digits={x.decimals} waiting={k.open} />;
      }))}
    </div>
  );
});

function Live({ inst }: { inst: Instrument }) {
  const { price } = useTick(inst.symbol);
  const ok = Number.isFinite(price) && price > 0;
  return <Price to={`/app/i/${inst.symbol}`} name={inst.symbol} price={ok ? price : null} pct={ok && inst.prevClose > 0 ? (price / inst.prevClose - 1) * 100 : null} digits={inst.decimals} waiting />;
}

function Price({ name, price, pct, digits, waiting, to }: { name: string; price: number | null; pct: number | null; digits: number; waiting: boolean; to?: string }) {
  const body = (
    <>
      <b>{name}</b>
      {price === null ? (
        <span className="t3">{waiting ? UPDATING : "—"}</span>
      ) : (
        <>
          <span>{fmtNum(price, digits)}</span>
          {pct !== null && (
            <span className={upDown(pct)}>
              {arrow(pct)} {fmtSignedPct(pct)}
            </span>
          )}
        </>
      )}
    </>
  );
  return to ? <Link to={to} className="ticker__item mono">{body}</Link> : <span className="ticker__item mono">{body}</span>;
}
