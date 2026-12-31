// What a shared card says. Pure text: the picture and the buttons are in components/share.tsx.

export interface ShareItem {
  /** Shown big: RELIANCE, GOLD. */
  symbol: string;
  name: string;
  /** "Short call", "Points up", "Uptrend". */
  headline: string;
  tone: "up" | "down" | "flat" | "wait";
  price: string | null;
  changePct: number | null;
  /** When the price is from: "28 Dec, 15:30". */
  when: string | null;
  rows: [string, string][];
  /** Who is behind it: the analyst, or what the list is. */
  by?: string | null;
  levels?: { stop: number; entryLow: number; entryHigh: number; target1: number; target2: number; price: number } | null;
  /** Where the link opens, on this site. */
  path: string;
  /** Which card it came from (analytics). */
  from: string;
}

const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date in India, YYYY-MM-DD. */
export const istDate = (ms: number): string => new Date(ms + 19_800_000).toISOString().slice(0, 10);

/** The link carries the day it was shared, never a price: a price in a link could be made up. */
export function shareUrl(origin: string, path: string, now: number): string {
  return `${origin}${path}${path.includes("?") ? "&" : "?"}shared=${istDate(now)}`;
}

/** The day in a shared link, or null when it's missing, malformed or in the future. */
export function sharedDay(search: string, now: number): string | null {
  const d = new URLSearchParams(search).get("shared");
  return d && DATE.test(d) && Number.isFinite(Date.parse(d)) && d <= istDate(now) ? d : null;
}

/** WhatsApp shows *this* as bold; strip it from anything that isn't ours. */
const plain = (s: string) => s.replace(/[*_~`]/g, " ").replace(/\s+/g, " ").trim();

export function shareText(x: ShareItem, url: string): string {
  return [
    `*${plain(x.symbol)}* · ${plain(x.headline)}`,
    x.name && plain(x.name) !== plain(x.symbol) ? plain(x.name) : null,
    x.price ? `${x.price}${x.changePct === null ? "" : ` (${pct(x.changePct)})`}${x.when ? `, ${x.when}` : ""}` : null,
    "",
    ...x.rows.map(([k, v]) => `${k}: ${plain(v)}`),
    x.by ? plain(x.by) : null,
    "",
    x.path.startsWith("/app/i/") ? "See what it has done since:" : "See the latest:",
    url,
    "",
    "_Information, not investment advice._",
  ]
    .filter((l): l is string => l !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/** What a friend gets on WhatsApp with the invite link. */
export const inviteText = (link: string, days: number): string => `I use Tudumm to see which NSE stocks look strong or weak, with an entry, a Safe price and targets for each consideration. Join with my link and its Intermediate plan is free for ${days} days, no card needed:\n${link}\n\nIt shows data and analysis, not investment advice.`;
export const whatsappUrl = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** The close on the day a card was shared (or the last one before it) against the latest price. */
export function sinceShared(bars: { t: number; c: number }[], day: string, price: number): { from: number; pct: number; date: string } | null {
  const at = [...bars].reverse().find((b) => istDate(b.t * 1000) <= day);
  if (!at || !(at.c > 0) || !(price > 0)) return null;
  return { from: at.c, pct: (price / at.c - 1) * 100, date: istDate(at.t * 1000) };
}
