// What the public pages (/stocks, /lists, /sectors, /market) are made of. The nightly runner works it out from
// the day's closing prices (runner/lib/pages.ts) and the Worker only lays it out. Types and keys, no logic but the shard.

/** The share pages are split over this many rows, so one page reads and parses a small part. */
export const SHARDS = 16;
export const sharesKey = (n: number) => `page:shares:${n}`;
export const INDEX_KEY = "page:index";
export const LISTS_KEY = "page:lists";
export const DAY_PREFIX = "page:day:";

/** Which row a share's page is in. Runner and Worker must agree. */
export function shardOf(symbol: string): number {
  let h = 0;
  for (let i = 0; i < symbol.length; i++) h = (h * 31 + symbol.charCodeAt(i)) >>> 0;
  return h % SHARDS;
}

export interface SharePage {
  symbol: string;
  name: string;
  /** Traded enough, for long enough, to say something useful about. Only these are offered to search engines. */
  full: boolean;
  o: number;
  h: number;
  l: number;
  c: number;
  changePct: number;
  volume: number;
  /** Traded value, ₹ crore: that day, and the 20-day average. */
  valueCr: number;
  avgValueCr: number | null;
  /** Volume against its own 20-day average. 1 = usual. */
  volumeX: number | null;
  /** Change in % over about a week, a month, three months, six months and a year. Dividends are not added. */
  returns: [number | null, number | null, number | null, number | null, number | null];
  /** Highest and lowest price over `span` sessions (250 is about a year), with their dates. */
  high: [price: number, date: string];
  low: [price: number, date: string];
  span: number;
  /** Average closing price over 20, 50 and 200 sessions. */
  avg: [number | null, number | null, number | null];
  /** The middle day's range over about three months, % of the price. */
  swingPct: number | null;
  /** Share of `full` shares it did better than, over six months and a year. */
  rank: [number | null, number | null];
  /** A close about every week, oldest first, and the date of the first. */
  weekly: number[];
  weeklyFrom: string;
  /** Latest sessions, newest first. */
  days: [date: string, open: number, high: number, low: number, close: number, volume: number][];
  /** Shares whose daily moves were most like this one's over six months (1 = identical). */
  like: [symbol: string, name: string, match: number][];
}
export interface SharesPageSnapshot { date: string; rows: SharePage[] }

/** Every share with a full page, most traded first. */
export type IndexRow = [symbol: string, name: string, close: number, changePct: number];
export interface IndexSnapshot { date: string; rows: IndexRow[] }

export const LIST_IDS = ["top-gainers", "top-losers", "most-traded", "52-week-high", "52-week-low", "unusual-volume", "crossed-200-day-average", "falling-trend", "calmest-shares"] as const;
export type ListId = (typeof LIST_IDS)[number];
/** The last number means something different on each list: see LISTS in site/lists.ts. */
export type ListRow = [symbol: string, name: string, close: number, changePct: number, value: number];
export interface ListsSnapshot {
  date: string;
  /** Shares the lists are picked from: ₹5 crore or more traded on an average day, ₹20 or more a share. */
  from: number;
  lists: Record<ListId, { total: number; rows: ListRow[] }>;
  /** The shares Tudumm reads live: close, change, six-month change and trend, for the sector pages. */
  sectors: [symbol: string, close: number, changePct: number, sixMonths: number | null, trend: 1 | 0 | -1][];
}

export interface DaySnapshot {
  date: string;
  /** Session before this one. */
  prev: string | null;
  up: number;
  down: number;
  flat: number;
  /** Of the `from` shares: how many closed above their 50- and 200-day averages, in %. */
  from: number;
  above50Pct: number;
  above200Pct: number;
  highs: number;
  lows: number;
  valueCr: number;
  /** Traded value against the 20 sessions before. 1 = usual. */
  valueX: number | null;
  indices: [symbol: string, close: number, changePct: number][];
  gainers: ListRow[];
  losers: ListRow[];
  traded: ListRow[];
  /** Average move of the large shares Tudumm follows, by sector. */
  sectors: [sector: string, changePct: number, shares: number][];
}
