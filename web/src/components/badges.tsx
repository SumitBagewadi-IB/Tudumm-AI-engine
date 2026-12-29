import { Link } from "react-router-dom";
import { AlertTriangle, RefreshCw, WifiOff } from "lucide-react";
import type { Instrument } from "../engine/types";
import { useData } from "./DataProvider";
import { useNetState, ping } from "../api/client";
import { useEffect, useState } from "react";
import { useNow } from "../engine/live";
import { nseSession } from "../engine/sessions";

/* ---------------- freshness ---------------- */
export interface FreshInfo {
  label: string;
  short: string;
  tone: "rt" | "delayed" | "eod" | "old";
  title: string;
}

export function fmtAsOf(iso: string | null | undefined, opts: { date?: boolean } = {}): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  const today = new Date().toDateString() === d.toDateString();
  const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (today && !opts.date) return hm;
  return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${hm}`;
}

export function freshness(inst: Instrument): FreshInfo | null {
  if (!inst.freshness && !inst.source) return null;
  let label: string;
  let short: string;
  let tone: FreshInfo["tone"];
  switch (inst.freshness) {
    case "realtime":
      label = "LIVE PRICE";
      short = "LIVE";
      tone = "rt";
      break;
    case "eod":
      label = "LAST CLOSE";
      short = "CLOSE";
      tone = "eod";
      break;
    default:
      label = "LIVE";
      short = "LIVE";
      tone = "delayed";
  }
  // an old price must never carry a "real-time" label
  if (inst.stale) {
    const open = nseSession().state === "open";
    label = open ? "UPDATING" : `LAST PRICE${inst.asOf ? ` · ${fmtAsOf(inst.asOf, { date: true })}` : ""}`;
    short = open ? "WAIT" : "LAST";
    tone = "old";
  } else if (inst.freshness === "realtime" && nseSession().state !== "open") {
    label = "LAST CLOSE"; // the market is shut, so nothing is live
    short = "CLOSE";
    tone = "eod";
  }
  const asOf = inst.asOf && !inst.stale ? ` · price as of ${fmtAsOf(inst.asOf, { date: inst.freshness === "eod" })}` : "";
  return { label, short, tone, title: `${label}${asOf}` };
}

/** Full freshness badge, e.g. `LIVE PRICE`. */
export function FreshnessBadge({ inst, compact = false }: { inst: Instrument; compact?: boolean }) {
  const f = freshness(inst);
  if (!f) return null;
  return (
    <span className="fresh-wrap">
      <span className={`fresh fresh--${f.tone} ${compact ? "fresh--compact" : ""}`} title={f.title} aria-label={f.title}>
        <i aria-hidden="true" />
        {compact ? f.short : f.label}
      </span>
    </span>
  );
}

/* ---------------- engine v0 tag ---------------- */
export const ENGINE_EXPLAINER =
  "Calls are informational, not investment advice. The confidence score ranks setups against each other; it is not a probability of profit. Every call and its result goes on the public ledger.";

/** Was the "ENGINE V0 · UNCALIBRATED" chip. Internals aren't shown to end users; the plain-language
 *  disclaimer (ENGINE_EXPLAINER / LIVE_DISCLAIMER) covers what they need to know. */
export function EngineTag(_props: { className?: string }) {
  return null;
}

/* ---------------- disclaimer ---------------- */
export const BETA_DISCLAIMER = "Tudumm is in beta. Signals are probabilistic and not investment advice. Trading involves risk of loss.";
export const LIVE_DISCLAIMER =
  "Calls are informational, not investment advice, and any call can lose money. Each price shows whether it is live or the last close.";

export function Disclaimer({ className = "" }: { className?: string }) {
  return <p className={`disclaimer ${className}`}>{LIVE_DISCLAIMER}</p>;
}

/* ---------------- banners ---------------- */
export function DataBanner() {
  const d = useData();
  if (d.phase === "ready" && d.stale) {
    return (
      <div className="banner banner--info" role="status">
        <RefreshCw size={15} aria-hidden="true" />
        <p>
          <b>Live prices are lagging.</b>{" "}
          <span className="t2">Prices are hidden until they're current again. Retrying automatically.{d.reason ? ` ${d.reason}` : ""}</span>
        </p>
        <button type="button" className="btn btn--sm" onClick={d.retry}>
          <RefreshCw size={13} aria-hidden="true" /> Retry now
        </button>
      </div>
    );
  }
  return null;
}

/** Full-width state for screens that need market data when none is available. */
export function LiveUnavailable({ compact = false }: { compact?: boolean }) {
  const d = useData();
  const now = useNow(1000);
  if (d.phase === "loading") {
    return (
      <div className={`live-na ${compact ? "live-na--compact" : ""}`} role="status" aria-live="polite">
        <span className="live-na__beats" aria-hidden="true">
          <i />
          <i />
        </span>
        <p className="live-na__title">Loading live market data…</p>
      </div>
    );
  }
  const secs = d.nextRetryAt ? Math.max(0, Math.ceil((d.nextRetryAt - now) / 1000)) : null;
  return (
    <div className={`live-na ${compact ? "live-na--compact" : ""}`} role="status" aria-live="polite">
      <AlertTriangle size={compact ? 16 : 20} aria-hidden="true" />
      <p className="live-na__title">Live data temporarily unavailable — retrying</p>
      {d.reason && <p className="live-na__why">{d.reason}</p>}
      {!compact && <p className="live-na__fine">Tudumm never fills gaps with made-up or cached numbers. Prices and calls appear here as soon as they arrive.</p>}
      <p className="live-na__meta mono">
        {secs !== null ? `next attempt in ${secs}s` : "retrying"}
        {d.unavailable.length ? ` · ${d.unavailable.length} instruments waiting on their source` : ""}
      </p>
      <button type="button" className="btn btn--sm" onClick={d.retry}>
        <RefreshCw size={13} aria-hidden="true" /> Retry now
      </button>
    </div>
  );
}

export function OfflineBanner() {
  const net = useNetState();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!net.offline) return;
    const delay = Math.min(30_000, 3000 * 2 ** Math.min(tries, 4));
    const t = window.setTimeout(async () => {
      const ok = await ping();
      if (!ok) setTries((n) => n + 1);
    }, delay);
    return () => window.clearTimeout(t);
  }, [net.offline, tries]);
  useEffect(() => {
    if (!net.offline) setTries(0);
  }, [net.offline]);
  if (!net.offline) return null;
  return (
    <div className="banner banner--critical" role="alert">
      <WifiOff size={15} aria-hidden="true" />
      <p>
        <b>You're offline or Tudumm can't be reached.</b> <span className="t2">Retrying automatically…</span>
      </p>
      <button type="button" className="btn btn--sm" onClick={() => void ping()}>
        <RefreshCw size={13} aria-hidden="true" /> Retry now
      </button>
    </div>
  );
}

/** Honest "not available" state for a widget, with the API's reason. */
export function NAState({ title, reason, children }: { title: string; reason?: string | null; children?: React.ReactNode }) {
  return (
    <div className="na-box hatch-soft">
      <AlertTriangle size={16} aria-hidden="true" />
      <div>
        <p className="na-box__title">{title}</p>
        {reason && <p>{reason}</p>}
        {children}
      </div>
    </div>
  );
}

/** `source · as of hh:mm` footnote every live widget carries. */
export function SourceLine({ source, asOf, extra }: { source?: string | null; asOf?: string | null; extra?: string }) {
  void source; // data vendors aren't shown to end users; only how fresh the data is
  if (!asOf && !extra) return null;
  return (
    <p className="src-line mono">
      {asOf && <span>as of {fmtAsOf(asOf)}</span>}
      {extra && <span> · {extra}</span>}
    </p>
  );
}

export function LegalLinks() {
  return (
    <>
      <Link to="/terms">Terms</Link>
      <Link to="/privacy">Privacy</Link>
      <Link to="/risk">Risk disclosure</Link>
      <Link to="/app/support">Support</Link>
    </>
  );
}
