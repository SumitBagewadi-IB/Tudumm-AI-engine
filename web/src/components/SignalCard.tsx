import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Bookmark, BookmarkCheck, Copy } from "lucide-react";
import { track } from "../api/events";
import { orderText } from "../engine/order";
import { copyText } from "./Strikes";
import type { Instrument, LiveStatus, Signal, TradeSignal } from "../engine/types";
import { isTrade } from "../engine/types";
import { rAt } from "../engine/universe";
import { fmtAgo, fmtR, fmtSignedPct, upDown } from "../engine/format";
import { issuedAtMs, useLiveStatus, useNow, useTick } from "../engine/live";
import { FreshnessBadge } from "./badges";
import { mood } from "../engine/mood";
import { MoodChecks, MoodRing, MoodScale } from "./Mood";
import { trackingStore, useStore } from "../engine/profile";
import { toggleTracking } from "./callAlerts";
import { DirectionPill, LevelsRow, LivePrice, StatusPill, TradeMap, distanceToZone } from "./signal";
import { ShareButton } from "./share";
import { instrumentItem } from "./shareItems";
import { useCountUp, useReducedMotion } from "./hooks";

const REGIME_LABEL: Record<string, string> = {
  "trending-up": "Trending up",
  "trending-down": "Trending down",
  range: "Range",
  "high-vol": "High volatility",
  mixed: "Mixed",
  unknown: "Not evaluated",
};
export function regimeLabel(r: string) {
  return REGIME_LABEL[r] ?? r;
}

export interface SignalCardProps {
  inst: Instrument;
  /** Run the Reveal on mount after this delay (ms). null = render settled. */
  revealDelay?: number | null;
  trackable?: boolean;
  /** Card links to the instrument page; null disables the link. */
  linkTo?: string | null;
  variant?: "default" | "hero" | "anatomy";
  /** Override the shown status. */
  statusOverride?: LiveStatus;
  className?: string;
  /** Shown above the buttons of a trade call. */
  extra?: ReactNode;
}

export function SignalCard({
  inst,
  revealDelay = null,
  trackable = false,
  linkTo,
  variant = "default",
  statusOverride,
  className = "",
  extra,
}: SignalCardProps) {
  const s = inst.signal;
  const liveStatus = useLiveStatus(inst.symbol);
  const status = statusOverride ?? liveStatus;
  const reduced = useReducedMotion();
  const [revealKey, setRevealKey] = useState<string | null>(revealDelay !== null ? "mount" : null);

  // a new engine call replaced the previous one between polls -> run the Reveal
  const prevId = useRef(s.id);
  useEffect(() => {
    if (prevId.current !== s.id && s.live && isTrade(s)) setRevealKey(`live-${s.id}`);
    prevId.current = s.id;
  }, [s]);

  const delay = revealKey === "mount" ? (revealDelay ?? 0) : 0;
  const href = linkTo === undefined ? `/app/i/${inst.symbol}` : linkTo;
  // the animation class is removed on a timer, so the card always settles to its final state
  // even where CSS animations / rAF are throttled
  const [animating, setAnimating] = useState(revealKey !== null);
  useEffect(() => {
    if (revealKey === null) return;
    setAnimating(true);
    const t = window.setTimeout(() => setAnimating(false), delay + 1500);
    return () => window.clearTimeout(t);
  }, [revealKey, delay]);
  const revealing = animating && revealKey !== null && !reduced;
  const style = { "--reveal-delay": `${delay}ms` } as CSSProperties;

  const tone = status === "sit_out" ? "sitout" : isTrade(s) ? s.direction.toLowerCase() : "sitout";

  return (
    <article
      key={revealKey ?? "static"}
      className={`sc sc--${tone} sc--${variant} ${revealing ? "is-revealing" : ""} ${className}`}
      style={style}
      aria-label={`${inst.symbol} consideration`}
    >
      <span className="sc__sweep" aria-hidden="true" />
      <CardHeader inst={inst} href={href} />
      {status === "sit_out" || !isTrade(s) ? (
        <SitOutBody inst={inst} />
      ) : (
        <TradeBody inst={inst} s={s} status={status} revealKey={revealKey} delay={delay} trackable={trackable} extra={extra} />
      )}
    </article>
  );
}

function CardHeader({ inst, href }: { inst: Instrument; href: string | null }) {
  const s = inst.signal;
  const now = useNow(15_000);
  const mins = (now - issuedAtMs(inst)) / 60_000;
  const symbol = <span className="sc__sym mono">{inst.symbol}</span>;
  return (
    <header className="sc__head">
      <div className="sc__title">
        {href ? (
          <Link to={href} className="sc__link" aria-label={`Open ${inst.symbol} deep-dive`}>
            {symbol}
          </Link>
        ) : (
          symbol
        )}
        <span className="sc__name">{inst.name}</span>
        {isTrade(s) && (
          <span className="chip chip--hash sc__id" title="This consideration's number" data-anchor="ledger">
            #{s.id}
          </span>
        )}
      </div>
      <div className="sc__meta">
        <span className="chip">{inst.exchange}</span>
        {isTrade(s) && <span className="chip">{s.timeframe}</span>}
        {isTrade(s) && <span className="chip">{s.style}</span>}
        {isTrade(s) && s.analyst && <span className="chip">Analyst: {s.analyst.name}</span>}
        <FreshnessBadge inst={inst} compact />
        <span className="sc__ago mono">{`${s.live && !isTrade(s) ? "checked" : "issued"} ${fmtAgo(Math.max(0, mins))}`}</span>
      </div>
    </header>
  );
}

function TradeBody({
  inst,
  s,
  status,
  revealKey,
  delay,
  trackable,
  extra,
}: {
  inst: Instrument;
  s: TradeSignal;
  status: LiveStatus;
  revealKey: string | null;
  delay: number;
  trackable: boolean;
  extra?: ReactNode;
}) {
  const conf = useCountUp(Math.round(s.confidence * 100), revealKey, 950, delay + 260);
  const t = useTick(inst.symbol);
  const tracked = useStore(trackingStore).includes(inst.symbol);
  const r = rAt(s, t.price);
  const filled = status === "active" || status === "t1_hit";
  const dz = distanceToZone(s, t.price);
  return (
    <>
      <div className="sc__verdict">
        <div className="sc__pills">
          <DirectionPill direction={s.direction} size="lg" />
          <StatusPill status={status} />
        </div>
        <div className="sc__conf" data-anchor="confidence">
          <span className="sc__conf-num mono">{Math.round(conf)}%</span>
          <span className="sc__conf-lab">confidence</span>
        </div>
      </div>
      <div className="sc__live">
        <LivePrice inst={inst} showChange />
        {filled ? (
          <span className={`sc__ur mono ${upDown(r)}`} title="Unrealized move in R (multiples of initial risk)">
            {fmtR(r)} <span className="t3">open</span>
          </span>
        ) : (
          <span className="sc__ur mono t2" title="Distance from price to the entry zone">
            {fmtSignedPct(-dz)} <span className="t3">to entry</span>
          </span>
        )}
      </div>
      <Reading s={s} />
      <TradeMap inst={inst} signal={s} status={status} />
      <LevelsRow inst={inst} s={s} />
      {s.invalidation && (
        <p className="sc__inv" data-anchor="invalidation">
          <span>Invalidated if:</span> {s.invalidation}
        </p>
      )}
      {extra}
      {trackable && (
        <footer className="sc__foot">
          <button
            type="button"
            className={`sc__track ${tracked ? "is-on" : ""}`}
            aria-pressed={tracked}
            onClick={() => toggleTracking(inst.symbol)}
            title={tracked ? "Stop tracking this consideration in Your risk" : "Track this consideration in Your risk"}
          >
            {tracked ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
            {tracked ? "Tracking" : "Track"}
          </button>
          {status !== "t1_hit" && <CopyOrder inst={inst} s={s} className="sc__track" from="momentum" />}
          <ShareButton className="sc__track sc__share" item={() => instrumentItem(inst, t, status, "signals")} />
        </footer>
      )}
    </>
  );
}

/** The call's prices, ready to paste, in steps the exchange accepts. */
export function CopyOrder({ inst, s, className, from }: { inst: Instrument; s: TradeSignal; className: string; from: string }) {
  return (
    <button
      type="button"
      className={className}
      title="Copy the entry, Safe price and targets, rounded to prices your broker accepts"
      onClick={() => {
        void copyText(orderText(inst.symbol, s, inst.assetClass === "index"), "Order prices copied");
        track("order_copy", { symbol: inst.symbol, from });
      }}
    >
      <Copy size={14} aria-hidden="true" /> Copy prices
    </button>
  );
}

function SitOutBody({ inst }: { inst: Instrument }) {
  const s = inst.signal;
  return (
    <>
      <Reading s={s} big />
      <div className="sc__live">
        <LivePrice inst={inst} showChange />
      </div>
      <MoodScale m={mood(s)} />
      <MoodChecks m={mood(s)} />
    </>
  );
}

/** The reading behind the card: the face, the word and one line of why. */
function Reading({ s, big = false }: { s: Signal; big?: boolean }) {
  const m = mood(s);
  if (!big && m.side === null) return null;
  return (
    <div className={`sc__read ${big ? "sc__read--big" : ""}`}>
      <span className="sc__ring" data-anchor="confluence">
        <MoodRing m={m} size={big ? 84 : 52} />
      </span>
      <div data-anchor="why">
        <b className={`mcard__side is-${m.side ?? "none"}`}>{m.label}</b>
        <p>{m.why}</p>
      </div>
    </div>
  );
}
