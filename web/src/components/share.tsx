// Share any card: a picture made in the browser, a ready-written WhatsApp message, and a dated link that
// shows whoever opens it what the price has done since.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Copy, Download, Share2, X } from "lucide-react";
import { track } from "../api/events";
import { marketApi } from "../api/market";
import { openSignIn, useSession } from "../api/session";
import { useApi } from "../api/useApi";
import { fmtDate, fmtPrice, fmtSignedPct } from "../engine/format";
import { useTick } from "../engine/live";
import { istDate, sharedDay, shareText, shareUrl, sinceShared, whatsappUrl, type ShareItem } from "../engine/share";
import { getInstrument, useDataset } from "../engine/universe";
import type { Instrument } from "../engine/types";
import { toast } from "./ui";

/* ---------------- open / close ---------------- */
let current: ShareItem | null = null;
const subs = new Set<() => void>();
const set = (x: ShareItem | null) => {
  current = x;
  subs.forEach((l) => l());
};
const useCurrent = () =>
  useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => current,
  );

export function WhatsAppIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.04 2a9.9 9.9 0 0 0-8.5 14.98L2 22l5.16-1.5A9.93 9.93 0 1 0 12.04 2Zm0 1.8a8.12 8.12 0 1 1-4.3 15.02l-.3-.19-3.06.9.92-2.98-.2-.31A8.12 8.12 0 0 1 12.04 3.8ZM8.6 7.4c-.18 0-.47.07-.72.34-.25.27-.95.93-.95 2.26s.97 2.62 1.1 2.8c.14.18 1.9 3.03 4.69 4.12 2.32.92 2.79.74 3.3.69.5-.05 1.62-.66 1.85-1.3.23-.65.23-1.2.16-1.31-.07-.12-.25-.19-.53-.33-.27-.14-1.62-.8-1.87-.89-.25-.09-.43-.14-.62.14-.18.27-.7.89-.86 1.07-.16.18-.32.2-.59.07-.27-.14-1.15-.43-2.2-1.36-.8-.72-1.36-1.62-1.52-1.9-.16-.27-.02-.42.12-.55.12-.13.27-.32.41-.48.14-.16.18-.27.27-.46.1-.18.05-.34-.02-.48-.07-.14-.6-1.5-.84-2.04-.2-.48-.42-.48-.61-.48Z" />
    </svg>
  );
}

/** `icon` is the small round button on tiles; otherwise it says "Share". */
export function ShareButton({ item, icon = false, className = "" }: { item: () => ShareItem; icon?: boolean; className?: string }) {
  return (
    <button
      type="button"
      className={icon ? `shareicon ${className}` : className || "btn btn--sm"}
      aria-label={`Share ${icon ? item().symbol : ""} on WhatsApp`.replace("  ", " ")}
      title="Share on WhatsApp"
      onClick={() => set(item())}
    >
      <WhatsAppIcon size={icon ? 15 : 14} />
      {!icon && "Share"}
    </button>
  );
}

/* ---------------- the picture ---------------- */
const W = 1080;
const H = 1080;
const C = { bg: "#0A0B0D", panel: "#13161B", line: "#323946", text: "#EEEAE0", dim: "#A9A69A", brand: "#F5B841", up: "#3DD68C", down: "#FF5C4D", flat: "#8E9AAF", wait: "#F5B841" };
const UI = '"Geist Variable", "Geist", system-ui, sans-serif';
const MONO = '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace';
const SERIF = '"Instrument Serif", Georgia, serif';

/** Draw text, shrinking it until it fits. */
function fit(g: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, px: number, font: (px: number) => string, min = 22) {
  let size = px;
  g.font = font(size);
  while (size > min && g.measureText(text).width > max) g.font = font((size -= 2));
  let t = text;
  while (t.length > 1 && g.measureText(t).width > max) t = `${t.slice(0, -2).trimEnd()}…`;
  g.fillText(t, x, y);
  return g.measureText(t).width;
}

async function drawCard(x: ShareItem): Promise<Blob | null> {
  await Promise.all([`600 40px ${UI}`, `600 40px ${MONO}`, `40px ${SERIF}`].map((f) => document.fonts.load(f, "₹Aa1").catch(() => [])));
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d");
  if (!g) return null;
  const tone = C[x.tone];
  const pad = 76;
  const right = W - pad;
  g.fillStyle = C.bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W, 0, 0, W, 0, 900);
  glow.addColorStop(0, `${tone}40`);
  glow.addColorStop(1, `${tone}00`);
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  g.fillStyle = tone;
  g.fillRect(0, 0, 12, H);
  g.textBaseline = "alphabetic";

  // mark
  g.fillStyle = C.brand;
  g.globalAlpha = 0.78;
  g.beginPath();
  g.arc(pad + 8, 110, 8, 0, 7);
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(pad + 34, 90, 16, 0, 7);
  g.fill();
  g.fillStyle = C.text;
  g.font = `56px ${SERIF}`;
  g.fillText("tudumm", pad + 66, 116);

  g.fillStyle = C.text;
  fit(g, x.symbol, pad, 262, right - pad, 104, (p) => `700 ${p}px ${MONO}`, 44);
  g.fillStyle = C.dim;
  fit(g, x.name, pad, 314, right - pad, 36, (p) => `400 ${p}px ${UI}`);

  g.fillStyle = tone;
  fit(g, `${x.tone === "up" ? "↗ " : x.tone === "down" ? "↘ " : x.tone === "flat" ? "→ " : ""}${x.headline}`, pad, 408, right - pad, 62, (p) => `600 ${p}px ${UI}`, 34);

  if (x.price) {
    g.fillStyle = C.text;
    const chg = x.changePct === null ? "" : fmtSignedPct(x.changePct);
    const w = fit(g, x.price, pad, 500, right - pad - (chg ? 230 : 0), 58, (p) => `600 ${p}px ${MONO}`, 30);
    if (chg) {
      g.fillStyle = (x.changePct as number) >= 0 ? C.up : C.down;
      g.font = `600 38px ${MONO}`;
      g.fillText(chg, pad + w + 26, 498);
    }
  }

  let y = 570;
  const L = x.levels;
  if (L) {
    const lo = Math.min(L.stop, L.target2, L.price);
    const hi = Math.max(L.stop, L.target2, L.price);
    const px = (v: number) => pad + ((v - lo) / (hi - lo || 1)) * (right - pad);
    const mid = (L.entryLow + L.entryHigh) / 2;
    const bar = y + 40;
    const seg = (a: number, b: number, color: string) => {
      g.fillStyle = color;
      g.fillRect(Math.min(px(a), px(b)), bar, Math.abs(px(b) - px(a)), 14);
    };
    seg(L.stop, mid, `${C.down}99`);
    seg(mid, L.target2, `${C.up}99`);
    g.fillStyle = C.brand;
    g.fillRect(Math.min(px(L.entryLow), px(L.entryHigh)) - 3, bar - 10, Math.abs(px(L.entryHigh) - px(L.entryLow)) + 6, 34);
    g.fillStyle = C.text;
    g.fillRect(px(L.target1) - 2, bar - 8, 4, 30);
    const p = px(L.price);
    g.beginPath();
    g.moveTo(p - 15, bar - 38);
    g.lineTo(p + 15, bar - 38);
    g.lineTo(p, bar - 15);
    g.fill();
    y += 96;
  }

  // facts
  const rows = x.rows.slice(0, L ? 4 : 5);
  const step = L ? 58 : 72;
  rows.forEach(([k, v], i) => {
    const ry = y + 34 + i * step;
    g.fillStyle = C.line;
    g.fillRect(pad, ry + (step - 40) / 2 + 6, right - pad, 1);
    g.fillStyle = C.dim;
    g.font = `400 32px ${UI}`;
    g.fillText(k, pad, ry);
    const kw = g.measureText(k).width;
    g.fillStyle = C.text;
    g.textAlign = "right";
    fit(g, v, right, ry, right - pad - kw - 30, 34, (s) => `600 ${s}px ${MONO}`, 20);
    g.textAlign = "left";
  });

  g.fillStyle = C.text;
  if (x.by) fit(g, x.by, pad, 958, right - pad, 28, (p) => `500 ${p}px ${UI}`, 20);
  g.fillStyle = C.brand;
  g.font = `600 32px ${UI}`;
  g.fillText("tudumm.in", pad, 1016);
  g.fillStyle = C.dim;
  g.textAlign = "right";
  fit(g, `${x.when ? `Price: ${x.when}. ` : ""}Not investment advice.`, right, 1014, 700, 25, (p) => `400 ${p}px ${UI}`, 18);
  return new Promise((r) => cv.toBlob(r, "image/png"));
}

/* ---------------- the sheet ---------------- */
export function ShareSheet() {
  const x = useCurrent();
  const path = useLocation().pathname;
  useEffect(() => () => set(null), [path]);
  return x ? <Sheet x={x} /> : null;
}

function Sheet({ x }: { x: ShareItem }) {
  const [now] = useState(() => Date.now());
  const [pic, setPic] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const text = shareText(x, shareUrl(window.location.origin, x.path, now));
  const used = (how: string) => track("share", { symbol: x.symbol, from: x.from, how });

  useEffect(() => {
    let url: string | null = null;
    let gone = false;
    drawCard(x)
      .then((b) => {
        if (gone) return;
        if (!b) return setFailed(true);
        url = URL.createObjectURL(b);
        setPic({ file: new File([b], `tudumm-${x.symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`, { type: "image/png" }), url });
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [x]);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>(".sharebox__wa")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return set(null);
      if (e.key !== "Tab") return;
      const f = [...(box.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [])];
      const edge = e.shiftKey ? f[0] : f[f.length - 1];
      if (edge && document.activeElement === edge) {
        e.preventDefault();
        (e.shiftKey ? f[f.length - 1] : f[0])?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, []);

  const canSend = !!pic && typeof navigator.canShare === "function" && navigator.canShare({ files: [pic.file] });
  const sendPicture = async () => {
    if (!pic) return;
    try {
      await navigator.share({ files: [pic.file], text });
      used("picture");
      set(null);
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast("Couldn't open sharing. Send the message instead.");
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      used("copy");
      toast("Message copied");
    } catch {
      toast("Couldn't copy the message");
    }
  };

  return (
    <div className="modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && set(null)}>
      <div className="modal__box sheet sharebox" role="dialog" aria-modal="true" aria-labelledby="share-title" ref={box}>
        <header className="sheet__head">
          <h2 id="share-title" className="sheet__title serif">
            Share {x.symbol}
          </h2>
          <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Close" onClick={() => set(null)}>
            <X size={15} />
          </button>
        </header>
        <div className="sharebox__pic">{pic ? <img src={pic.url} alt={`${x.symbol}: ${x.headline}`} /> : <p className="t3">{failed ? "The picture couldn't be made. The message still works." : "Making the picture…"}</p>}</div>
        <a className="btn btn--lg sharebox__wa" href={whatsappUrl(text)} target="_blank" rel="noopener noreferrer" onClick={() => used("whatsapp")}>
          <WhatsAppIcon size={18} /> Send on WhatsApp
        </a>
        <div className="sharebox__more">
          {canSend && (
            <button type="button" className="btn" onClick={() => void sendPicture()}>
              <Share2 size={15} aria-hidden="true" /> Send the picture
            </button>
          )}
          {pic && !canSend && (
            <a className="btn" href={pic.url} download={pic.file.name} onClick={() => used("download")}>
              <Download size={15} aria-hidden="true" /> Save the picture
            </a>
          )}
          <button type="button" className="btn" onClick={() => void copy()}>
            <Copy size={15} aria-hidden="true" /> Copy the message
          </button>
        </div>
        {x.path.startsWith("/app/i/") && <p className="t3 sharebox__note">The link shows your friend how the price has moved since today.</p>}
      </div>
    </div>
  );
}

/* ---------------- what the friend sees ---------------- */
export function SharedBanner() {
  const loc = useLocation();
  const nav = useNavigate();
  useDataset();
  const day = sharedDay(loc.search, Date.now());
  if (!day) return null;
  const sym = /^\/app\/i\/([^/]+)$/.exec(loc.pathname)?.[1];
  const inst = sym ? getInstrument(decodeURIComponent(sym)) : undefined;
  const close = () => {
    const p = new URLSearchParams(loc.search);
    p.delete("shared");
    p.delete("stock");
    nav({ pathname: loc.pathname, search: p.toString() }, { replace: true });
  };
  const stock = new URLSearchParams(loc.search).get("stock");
  return (
    <aside className="sharedbar" aria-label="Shared with you">
      <WhatsAppIcon size={18} />
      {inst ? (
        <Since inst={inst} day={day} />
      ) : (
        <p>
          <b>
            Shared with you on {fmtDate(day)}
            {stock && /^[A-Z0-9&-]{1,20}$/.test(stock) ? `: ${stock}` : ""}.
          </b>{" "}
          {stock ? "The list changes every trading evening. If the stock isn't below, it has dropped off or is on the full list, which comes with the Pro plan." : "The prices below are the latest ones."}
        </p>
      )}
      <Join symbol={inst?.symbol} />
      <button type="button" className="btn btn--ghost btn--icon btn--sm sharedbar__x" aria-label="Dismiss" onClick={close}>
        <X size={15} />
      </button>
    </aside>
  );
}

function Join({ symbol }: { symbol?: string }) {
  const s = useSession();
  useEffect(() => track("share_open", { symbol: symbol ?? null }), [symbol]);
  if (s.status === "signed_in" || s.status === "unknown") return null;
  return (
    <button type="button" className="btn btn--primary btn--sm" onClick={() => openSignIn(symbol ? `Sign in free to hear when ${symbol} gets a new consideration.` : "Sign in free to follow the stocks you care about.")}>
      Join free
    </button>
  );
}

function Since({ inst, day }: { inst: Instrument; day: string }) {
  const t = useTick(inst.symbol);
  const today = day === istDate(Date.now());
  const q = useApi(today ? null : `candles:${inst.symbol}:1D:shared`, () => marketApi.candles(inst.symbol, "1D", 300), { staleMs: 300_000 });
  const d = !today && q.data ? sinceShared(q.data.bars, day, t.price) : null;
  if (!d) {
    return (
      <p>
        <b>Shared with you {today ? "today" : `on ${fmtDate(day)}`}.</b> {inst.symbol} is at {fmtPrice(inst, t.price)}. Below: what the checks say and why.
      </p>
    );
  }
  return (
    <p>
      <b>
        {inst.symbol} is <span className={d.pct >= 0 ? "c-long" : "c-short"}>{fmtSignedPct(d.pct)}</span> since it was shared.
      </b>{" "}
      It closed at {fmtPrice(inst, d.from)} on {fmtDate(d.date)} and is at {fmtPrice(inst, t.price)} now.
    </p>
  );
}
