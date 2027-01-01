// Search: everything on the market in one box. What it finds comes from engine/search.ts; this file gathers
// the live numbers and draws them. A price that isn't current is never shown, here or anywhere else.
import { sideWord } from "../engine/words";
import { useSegments } from "../api/segments";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Clock, CornerDownLeft, Search, X } from "lucide-react";
import { instruments, useDataset } from "../engine/universe";
import { isTrade } from "../engine/types";
import { useAllTicks, useNow, useStatuses } from "../engine/live";
import { mood } from "../engine/mood";
import { lastCloseDay, nseSession } from "../engine/sessions";
import { buildIndex, search, type Entry, type Lean } from "../engine/search";
import { arrow, fmtDate, fmtNum, fmtPrice, fmtSignedPct, upDown, UPDATING } from "../engine/format";
import { marketApi, type FnoRow, type FuturePrices } from "../api/market";
import { useOpps } from "../api/opps";
import { useAnalysts } from "../api/analysts";
import { useApi } from "../api/useApi";
import { fnoAsOf } from "./Futures";
import { track } from "../api/events";

const PAGES: [string, string][] = [
  ["Momentum", "/app"], ["Portfolio", "/app/portfolio"], ["Position size calculator", "/app/size"], ["Trade journal", "/app/journal"], ["Practice portfolio", "/app/practice"], ["Paper trading", "/app/practice"], ["Brokerage and tax calculator", "/app/charges"], ["Charges calculator", "/app/charges"], ["Tax summary", "/app/tax"], ["Compare stocks", "/app/compare"], ["Journal", "/app/journal"], ["Opportunities", "/app/opportunities"], ["Analysts", "/app/analysts"], ["Segments", "/app/segments"],
  ["Plans", "/app/plans"], ["Profile", "/app/profile"], ["Account", "/app/account"], ["Support", "/app/support"],
];
const TRY: [string, string][] = [
  ["Passed the scan", "scan"], ["Top gainers", "top gainers"], ["Top losers", "top losers"], ["Trend up", "bullish"], ["Trend down", "bearish"], ["Open considerations", "open considerations"], ["Buyers adding", "buyers adding"],
  ["Futures & options", "futures and options"], ["Commodity", "commodity"], ["Currency", "currency"], ["Banks", "banks"], ["IT", "it sector"], ["Pharma", "pharma"], ["Auto", "auto"], ["Metals", "metals"], ["Energy", "energy"],
];
const KIND = { index: "Index", stock: "Stock", commodity: "Commodity future", currency: "Currency future", share: "Share" } as const;
const TREND: Record<Lean, string> = { up: "Trend up", down: "Trend down", flat: "Sideways" };
const RECENT = "tudumm.search.recent";
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function readRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}
function remember(key: string) {
  try {
    localStorage.setItem(RECENT, JSON.stringify([key, ...readRecent().filter((k) => k !== key)].slice(0, 5)));
  } catch {
    /* private window: nothing is remembered */
  }
}

/** Every searchable thing with its current numbers. */
function useEntries() {
  useDataset();
  const ticks = useAllTicks();
  const statuses = useStatuses();
  const seg = useSegments();
  const dir = useApi("market:shares", marketApi.shares, { refreshMs: 3_600_000 }).data;
  const opps = useOpps().data;
  const ai = useAnalysts().data?.ai ?? null;
  const now = useNow(5_000);
  const open = nseSession(now).state === "open";
  // the scan's own closes are shown only while they are the newest there are
  const closes = !open && !!dir?.date && dir.date >= lastCloseDay(now);
  const fno = useMemo(() => new Map((seg.data?.fno ?? []).map((r) => [r.symbol, r])), [seg.data]);
  const entries = useMemo(() => {
    const out = new Map<string, Entry>();
    const listed = new Map((opps?.available ? opps.rows : []).map((r) => [r.symbol, r]));
    const base = { listed: false, isNew: false, fno: false, buildUp: null, call: null, sector: null, aliases: [] as string[] };
    instruments.forEach((i, n) => {
      const price = ticks[i.symbol]?.price ?? i.price;
      const pct = ((price - i.prevClose) / i.prevClose) * 100;
      const m = mood(i.signal);
      const trade = isTrade(i.signal) && statuses[i.symbol] !== "sit_out" ? i.signal : null;
      const lean: Lean | null = trade ? (trade.direction === "LONG" ? "up" : "down") : m.side === null ? null : m.side === "bull" ? "up" : m.side === "bear" ? "down" : "flat";
      const o = listed.get(i.symbol);
      out.set(i.symbol, {
        ...base, key: i.symbol, kind: i.assetClass === "index" ? "index" : "stock", symbol: i.symbol, name: i.name, aliases: i.aliases, sector: i.sector ?? null, to: `/app/i/${i.symbol}`,
        pct: Number.isFinite(pct) ? pct : null, price: Number.isFinite(price) ? fmtPrice(i, price) : null, lean, leanLabel: m.side ? m.label : null,
        call: trade ? { direction: trade.direction, confidence: trade.confidence } : null,
        listed: !!o, isNew: o?.days === 1, fno: true, buildUp: fno.get(i.symbol)?.buildUp ?? null, weight: 10_000 - n,
      });
    });
    for (const kind of ["commodity", "currency"] as const) {
      const p: FuturePrices | undefined = seg.data?.[kind];
      p?.items.forEach((x, n) => {
        const old = p.open && !p.live;
        const lean = x.trend?.dir ?? null;
        out.set(`${kind}:${x.symbol}`, {
          ...base, key: `${kind}:${x.symbol}`, kind, symbol: x.symbol, name: x.name, to: `/app/segments?segment=${kind}`, pct: old ? null : x.changePct,
          price: old ? null : `${x.quote ?? "₹"}${fmtNum(x.price, x.decimals)}`, lean, leanLabel: lean ? TREND[lean] : null, weight: 9_000 - n,
        });
      });
    }
    // the nightly lists carry live prices for shares outside the tracked set
    const priced = new Map<string, { price: number | null; changePct: number | null }>();
    for (const t of ai?.tiers ?? []) for (const r of t.rows) priced.set(r.symbol, r);
    for (const r of listed.values()) priced.set(r.symbol, r);
    dir?.rows.forEach(([symbol, name, close, chg, up], n) => {
      if (out.has(symbol)) return;
      const p = priced.get(symbol);
      const o = listed.get(symbol);
      out.set(symbol, {
        ...base, key: symbol, kind: "share", symbol, name, to: null,
        pct: p ? p.changePct : closes ? chg : null, price: p ? (p.price === null ? null : inr(p.price)) : closes ? inr(close) : null,
        lean: up ? "up" : null, leanLabel: up ? TREND.up : up === 0 ? "Not in an uptrend" : null, listed: !!o, isNew: o?.days === 1, fno: !!o?.fut, buildUp: o?.fut?.buildUp ?? null, weight: 8_000 - n,
      });
    });
    return out;
  }, [ticks, statuses, seg.data, dir, opps, ai, fno, closes]);
  return { entries, fno, date: dir?.date ?? null, tracked: new Set([...(ai?.tiers ?? []).flatMap((t) => t.rows.map((r) => r.symbol))]), open };
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <Box onClose={onClose} /> : null;
}

interface Row { id: string; e?: Entry; page?: [string, string] }
interface Group { title: string; rows: Row[]; best?: boolean }

function Box({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [card, setCard] = useState<string | null>(null);
  const [recent, setRecent] = useState(readRecent);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { entries, fno, date, tracked, open: marketOpen } = useEntries();
  const asked = useDeferredValue(q.trim());
  const index = useMemo(() => buildIndex([...entries.values()]), [entries]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  const result = useMemo(() => (asked ? search(index, asked) : null), [index, asked]);
  const groups = useMemo<Group[]>(() => {
    const row = (e: Entry): Row => ({ id: e.key, e });
    const all = [...entries.values()];
    if (!result) {
      const live = all.filter((e) => e.kind === "stock" && e.pct !== null);
      const up = [...live].sort((a, b) => (b.pct as number) - (a.pct as number)).filter((e) => (e.pct as number) > 0).slice(0, 3);
      const down = [...live].sort((a, b) => (a.pct as number) - (b.pct as number)).filter((e) => (e.pct as number) < 0).slice(0, 3);
      const used = new Set<string>();
      const once = (title: string, list: (Entry | undefined)[]): Group => ({ title, rows: list.filter((e): e is Entry => !!e && !used.has(e.key) && !!used.add(e.key)).map(row) });
      return [
        once("Recent", recent.map((k) => entries.get(k))),
        once("Open considerations", all.filter((e) => e.call).sort((a, b) => (b.call?.confidence ?? 0) - (a.call?.confidence ?? 0)).slice(0, 4)),
        once("Passed the latest scan", all.filter((e) => e.listed).slice(0, 4)),
        once("Rising most", up),
        once("Falling most", down),
        once("Commodity and currency", ["commodity:GOLD", "commodity:SILVER", "commodity:CRUDEOIL", "currency:USDINR"].map((k) => entries.get(k))),
      ].filter((g) => g.rows.length);
    }
    const out: Group[] = [];
    if (result.best) out.push({ title: result.guess ? "Did you mean" : "Best match", rows: [row(result.best)], best: true });
    if (result.rows.length) out.push({ title: result.guess && !result.best ? "Did you mean" : result.understood.length ? result.understood.join(" · ") : result.best ? "Also found" : "Results", rows: result.rows.map(row) });
    const s = asked.toLowerCase();
    const pages = s.length >= 3 ? PAGES.filter(([t]) => t.toLowerCase().startsWith(s)) : [];
    if (pages.length) out.push({ title: "Pages", rows: pages.map((p) => ({ id: `page:${p[1]}`, page: p })) });
    return out;
  }, [result, entries, recent, asked]);
  const flat = groups.flatMap((g) => g.rows);
  const at = Math.min(sel, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const ask = (text: string) => {
    setQ(text);
    setSel(0);
    setCard(null);
    listRef.current?.scrollTo({ top: 0 });
  };
  const leave = (to: string) => {
    onClose();
    navigate(to);
  };
  const go = (r: Row | undefined) => {
    if (!r) return;
    track("search_open", { kind: r.page ? "page" : (r.e as Entry).kind, symbol: r.e?.symbol ?? null, typed: !!asked });
    if (r.page) return leave(r.page[1]);
    const e = r.e as Entry;
    remember(e.key);
    if (e.to) return leave(e.to);
    // no page of its own: its details open in place
    setRecent(readRecent());
    setCard((c) => (c === e.key ? null : e.key));
  };
  const onKey = (ev: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
    if (step) {
      ev.preventDefault();
      if (flat.length) setSel((at + step + flat.length) % flat.length);
    } else if (ev.key === "Enter" && ev.target === inputRef.current) {
      ev.preventDefault();
      go(flat[at]);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      if (q) ask("");
      else onClose();
    } else if (ev.key === "Tab") {
      const els = [...(ev.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("input, button")].filter((x) => x.offsetParent);
      const [first, last] = [els[0], els[els.length - 1]];
      if (ev.shiftKey ? document.activeElement === first : document.activeElement === last) {
        ev.preventDefault();
        (ev.shiftKey ? last : first)?.focus();
      }
    }
  };

  let idx = -1;
  return (
    <div className="cmdk" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cmdk__box" role="dialog" aria-modal="true" aria-label="Search the market" onKeyDown={onKey}>
        <div className="cmdk__bar">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            className="cmdk__input"
            placeholder="Any share, index, commodity or currency"
            value={q}
            onChange={(e) => ask(e.target.value)}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={flat[at] ? `cmdk-${at}` : undefined}
            aria-label="Search the market"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={60}
          />
          {q ? (
            <button type="button" className="cmdk__x" aria-label="Clear" onClick={() => (ask(""), inputRef.current?.focus())}>
              <X size={16} aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="cmdk__x" aria-label="Close search" onClick={onClose}>
              <kbd className="kbd">esc</kbd>
            </button>
          )}
        </div>
        <div className="cmdk__try" role="group" aria-label="Quick searches">
          {TRY.map(([label, text]) => (
            <button key={text} type="button" aria-pressed={q === text} onClick={() => (ask(q === text ? "" : text), inputRef.current?.focus({ preventScroll: true }))}>
              {label}
            </button>
          ))}
        </div>
        <div className="cmdk__list" id="cmdk-list" role="listbox" aria-label="Results" ref={listRef}>
          {!flat.length && (
            <div className="cmdk__empty">
              {!asked ? (
                "Loading the market…"
              ) : result?.understood.length ? (
                <>
                  Nothing matches <b>{result.understood.join(" · ")}</b> right now.{marketOpen ? " Prices may still be updating." : ""}
                </>
              ) : (
                <>
                  Nothing found for “{asked}”. Try a company name, an NSE symbol, or something like “bank stocks rising”.
                </>
              )}
            </div>
          )}
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <p className="cmdk__group eyebrow">{g.title}</p>
              {g.rows.map((r) => {
                const n = ++idx;
                const props = {
                  id: `cmdk-${n}`, "data-idx": n, role: "option", "aria-selected": n === at, onMouseMove: () => n !== at && setSel(n),
                  onClick: () => go(r),
                };
                if (r.page)
                  return (
                    <div key={r.id} {...props} className={`cmdk__item ${n === at ? "is-sel" : ""}`}>
                      <span className="cmdk__who"><b>{r.page[0]}</b></span>
                      <ArrowRight size={14} aria-hidden="true" className="t3" />
                    </div>
                  );
                const e = r.e as Entry;
                const big = g.best || card === e.key;
                return (
                  <div key={r.id} {...props} className={`cmdk__item ${n === at ? "is-sel" : ""} ${big ? "cmdk__item--big" : ""}`}>
                    <Line e={e} recent={g.title === "Recent"} selected={n === at} facts={!!result?.fno && !big} f={fno.get(e.symbol)} untracked={e.kind === "share" && !tracked.has(e.symbol) && !e.listed} />
                    {big && <Details e={e} f={fno.get(e.symbol)} date={date} go={leave} untracked={e.kind === "share" && !tracked.has(e.symbol) && !e.listed} marketOpen={marketOpen} />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Line({ e, recent, selected, facts, f, untracked }: { e: Entry; recent: boolean; selected: boolean; facts: boolean; f: FnoRow | undefined; untracked: boolean }) {
  return (
    <div className="cmdk__line">
      <span className="cmdk__who">
        <b className="mono">
          {recent && <Clock size={12} aria-hidden="true" />}
          {e.symbol}
        </b>
        <small>{e.name}</small>
      </span>
      <span className="cmdk__say">
        {e.call ? (
          <span className={e.call.direction === "LONG" ? "c-long" : "c-short"}>
            {sideWord(e.call.direction)} · {Math.round(e.call.confidence * 100)}%
          </span>
        ) : facts && f ? (
          <span className="t2">
            {f.pcr !== null ? `Put-call ${fmtNum(f.pcr, 2)}` : (f.buildUp ?? "")}
          </span>
        ) : (
          e.leanLabel && <span className={e.lean === "up" ? "c-long" : e.lean === "down" ? "c-short" : "t3"}>{e.leanLabel}</span>
        )}
        {e.listed && <span className="chip chip--brand">{e.isNew ? "New in scan" : "In the scan"}</span>}
      </span>
      <span className="cmdk__px mono">
        <span>{e.price ?? (untracked ? "" : UPDATING)}</span>
        {e.pct !== null && (
          <small className={upDown(e.pct)}>
            <span aria-hidden="true">{arrow(e.pct)}</span> {fmtSignedPct(e.pct)}
          </small>
        )}
      </span>
      {selected && e.to ? <CornerDownLeft size={14} aria-hidden="true" className="cmdk__go" /> : <ArrowRight size={14} aria-hidden="true" className="cmdk__go t3" />}
    </div>
  );
}

function Details({ e, f, date, go, untracked, marketOpen }: { e: Entry; f: FnoRow | undefined; date: string | null; go: (to: string) => void; untracked: boolean; marketOpen: boolean }) {
  const facts: [string, string][] = [["Type", KIND[e.kind] + (e.sector && e.kind === "stock" ? ` · ${e.sector}` : "")]];
  if (f?.future) facts.push([`${fmtDate(f.future.expiry).replace(/ \d{2}$/, "")} future`, fmtNum(f.future.price, 2)]);
  if (f && f.pcr !== null) facts.push(["Put-call ratio", fmtNum(f.pcr, 2)]);
  if (f && f.maxPain !== null) facts.push(["Max pain", fmtNum(f.maxPain, 0)]);
  if (e.buildUp) facts.push(["Futures positions", e.buildUp]);
  if (f) facts.push(["F&O data from", fnoAsOf(f)]);
  const act = (label: string, to: string, main = false) => (
    <button type="button" className={`btn btn--sm ${main ? "btn--primary" : ""}`} onClick={(ev) => (ev.stopPropagation(), go(to))}>
      {label}
    </button>
  );
  return (
    <div className="cmdk__more">
      <dl>
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {e.kind === "share" && (
        <p className="t3">
          {date ? `Checked in the scan of ${fmtDate(date)}: ${e.lean === "up" ? "it is above a rising 50-day average." : e.leanLabel === null ? "its trend isn't judged, because it is too new, too cheap, too jumpy or too little traded." : "it isn't in an uptrend."}` : ""}
          {untracked && e.price === null ? (marketOpen ? " Its price isn't followed live, so none is shown while the market is open." : " Today's closing price arrives with the evening scan.") : untracked && date ? ` The price is from the close on ${fmtDate(date)}.` : ""}
        </p>
      )}
      <p className="cmdk__acts">
        {e.kind === "index" || e.kind === "stock" ? act("Chart and analysis", e.to as string, true) : e.to ? act(`All ${e.kind === "commodity" ? "commodities" : "currencies"}`, e.to, true) : null}
        {(e.kind === "index" || e.kind === "stock") && act("Futures & options", "/app/segments?segment=fno")}
        {e.listed && act("See why it was picked", `/app/opportunities?stock=${encodeURIComponent(e.symbol)}`, e.kind === "share")}
      </p>
    </div>
  );
}
