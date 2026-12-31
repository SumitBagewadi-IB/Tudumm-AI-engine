// A person's own holdings: reading them from any broker's file, matching them to NSE symbols, adding them up.
// Pure, and it all runs in the browser: a file is never uploaded.
import type { Side } from "./mood";

export interface Own {
  symbol: string;
  qty: number;
  avg: number;
}
export type Finder = (name: string) => string | null;

const norm = (x: string) =>
  x
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/\b(LIMITED|LTD|THE|INDIA|CO|COMPANY|CORPORATION|CORP|INDUSTRIES|IND|EQ|NSE|BSE)\b|[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Finds the symbol for whatever a broker calls a share: its symbol, "NSE:SBIN-EQ" or its full name. */
export function finder(list: [symbol: string, name: string][]): Finder {
  const symbols = new Set(list.map(([s]) => s));
  const names = new Map<string, string | null>();
  for (const [s, n] of list) {
    const k = norm(n);
    if (k) names.set(k, names.has(k) ? null : s); // two companies with one name: don't guess
  }
  return (raw) => {
    const x = raw.toUpperCase().trim().replace(/^(NSE|BSE)\s*[:|]\s*/, "").replace(/\.(NS|BO)$/, "");
    if (symbols.has(x)) return x;
    const bare = x.replace(/[- ](EQ|BE|BZ|SM|ST)$/, "");
    if (symbols.has(bare)) return bare;
    return names.get(norm(x)) ?? null;
  };
}

/** One line of a CSV or a paste, with quotes respected. */
function cells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (q && line[i + 1] === '"') (cur += '"'), i++;
      else q = !q;
    } else if (c === sep && !q) out.push(cur), (cur = "");
    else cur += c;
  }
  return [...out, cur].map((x) => x.trim());
}
const number = (x: string | undefined): number => {
  const t = (x ?? "").replace(/[₹,\s]|^Rs\.?/gi, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
};

const SYMBOL = [/^(nse )?(trading ?)?symbol$/, /^(instrument|scrip|script|ticker|stock symbol|scrip code|nse code)( name)?$/, /^(stock|company|security|scrip|share|name)( name)?( of.*)?$/];
const QTY = [/^(net |total |holding |free |available )?(qty|quantity|shares|units)( available| held| holding)?$/, /\b(qty|quantity)\b/];
const AVG = [/^(avg|average)( buy| buying| purchase| cost| trade)?( price| cost| rate)?$/, /^(buy|purchase|cost)( avg| average)?( price| rate)?$/, /\b(avg|average)\b/];
const label = (x: string) => x.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
function column(head: string[], want: RegExp[], not: number[] = []): number {
  for (const re of want) {
    const i = head.findIndex((h, k) => !not.includes(k) && re.test(h));
    if (i >= 0) return i;
  }
  return -1;
}

export interface Parsed {
  items: Own[];
  /** Lines that named something Tudumm couldn't match. */
  unknown: string[];
}
/** Reads a broker's holdings file, or pasted lines such as "RELIANCE 10 2450". */
export function parseHoldings(text: string, find: Finder): Parsed {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).slice(0, 5000).filter((l) => l.trim());
  const items = new Map<string, Own>();
  const unknown = new Set<string>();
  const add = (name: string, qty: number, avg: number) => {
    if (!name || !(qty > 0) || !(avg >= 0)) return;
    const symbol = find(name);
    if (!symbol) return void unknown.add(name.slice(0, 60));
    const old = items.get(symbol);
    const all = (old?.qty ?? 0) + qty;
    items.set(symbol, { symbol, qty: all, avg: ((old?.qty ?? 0) * (old?.avg ?? 0) + qty * avg) / all });
  };
  // a table with headings, which may sit below a few title lines
  for (let h = 0; h < Math.min(lines.length, 40); h++) {
    const sep = [",", "\t", ";", "|"].find((s) => lines[h]!.split(s).length >= 3);
    if (!sep) continue;
    const head = cells(lines[h]!, sep).map(label);
    const s = column(head, SYMBOL);
    const q = column(head, QTY, [s]);
    const a = column(head, AVG, [s, q]);
    if (s < 0 || q < 0 || a < 0) continue;
    for (const l of lines.slice(h + 1)) {
      const c = cells(l, sep);
      if (!/^(grand )?total/i.test(c[s] ?? "")) add(c[s] ?? "", number(c[q]), number(c[a]));
    }
    return { items: [...items.values()], unknown: [...unknown] };
  }
  // plain lines: name, how many, average price
  for (const l of lines) {
    const m = /^(.+?)[\s,;|]+([\d,]+(?:\.\d+)?)[\s,;|x@]+₹?\s*([\d,]+(?:\.\d+)?)\s*$/i.exec(l.trim());
    if (m) add(m[1]!.trim(), number(m[2]), number(m[3]));
    else unknown.add(l.trim().slice(0, 60));
  }
  return { items: [...items.values()], unknown: [...unknown] };
}

export function merge(lists: Own[][]): Own[] {
  const out = new Map<string, Own>();
  for (const x of lists.flat()) {
    const o = out.get(x.symbol);
    const qty = (o?.qty ?? 0) + x.qty;
    out.set(x.symbol, { symbol: x.symbol, qty, avg: ((o?.qty ?? 0) * (o?.avg ?? 0) + x.qty * x.avg) / qty });
  }
  return [...out.values()];
}

export interface Read extends Own {
  /** Null while there's no current price. */
  price: number | null;
  changePct: number | null;
  side: Side | null;
}
export interface Summary {
  value: number;
  cost: number;
  gain: number;
  /** Rupees made or lost since the previous close. */
  today: number;
  /** Share of the value that reads each way, 0 to 100; "none" has no reading. */
  split: Record<Side | "none", number>;
  biggest: { symbol: string; pct: number } | null;
  unpriced: number;
}
export function summary(list: Read[]): Summary {
  const s: Summary = { value: 0, cost: 0, gain: 0, today: 0, split: { bull: 0, neutral: 0, bear: 0, none: 0 }, biggest: null, unpriced: 0 };
  let top: Read | null = null;
  for (const x of list) {
    if (x.price === null) {
      s.unpriced++;
      continue;
    }
    const v = x.price * x.qty;
    s.value += v;
    s.cost += x.avg * x.qty;
    if (x.changePct !== null && x.changePct > -100) s.today += v - v / (1 + x.changePct / 100);
    s.split[x.side ?? "none"] += v;
    if (!top || v > (top.price as number) * top.qty) top = x;
  }
  s.gain = s.value - s.cost;
  if (s.value > 0) {
    for (const k of Object.keys(s.split) as (keyof Summary["split"])[]) s.split[k] = (s.split[k] / s.value) * 100;
    if (top) s.biggest = { symbol: top.symbol, pct: (((top as Read).price as number) * (top as Read).qty * 100) / s.value };
  }
  return s;
}

export interface HealthLine { id: "one" | "sector" | "count" | "mood" | "loss"; ok: boolean; title: string; text: string }
const pctOf = (a: number, all: number) => Math.round((a / all) * 100);
/** How spread out the money is and where it leans. Only holdings with a current price count. */
export function health(list: (Read & { sector: string | null })[]): HealthLine[] {
  const rows = list.filter((r): r is Read & { sector: string | null; price: number } => r.price !== null && r.price * r.qty > 0).map((r) => ({ ...r, v: r.price * r.qty }));
  const all = rows.reduce((n, r) => n + r.v, 0);
  if (!(all > 0)) return [];
  const out: HealthLine[] = [];
  const big = rows.reduce((a, b) => (b.v > a.v ? b : a));
  const p = pctOf(big.v, all);
  out.push(p >= 25 ? { id: "one", ok: false, title: `${big.symbol} is ${p}% of your money.`, text: `If it fell 20%, you'd lose about ${Math.round(p / 5)}% of everything here.` } : { id: "one", ok: true, title: "No single stock dominates.", text: `The biggest, ${big.symbol}, is ${p}%.` });
  const by = new Map<string, number>();
  for (const r of rows) if (r.sector) by.set(r.sector, (by.get(r.sector) ?? 0) + r.v);
  const known = [...by.values()].reduce((a, b) => a + b, 0);
  const top = [...by].sort((a, b) => b[1] - a[1])[0];
  // a sector can only be called big or small when most of the money has one
  if (top && rows.length > 1) {
    const s = pctOf(top[1], all);
    if (s >= 40) out.push({ id: "sector", ok: false, title: `${s}% is in one sector: ${top[0]}.`, text: "Stocks in a sector often fall together." });
    else if (known / all >= 0.8) out.push({ id: "sector", ok: true, title: "Spread over sectors.", text: `The biggest, ${top[0]}, is ${s}%.` });
  }
  if (rows.length < 5) out.push({ id: "count", ok: false, title: rows.length === 1 ? "You own one stock." : `You own ${rows.length} stocks.`, text: "With so few, one bad result matters a lot." });
  else if (rows.length > 30) out.push({ id: "count", ok: false, title: `You own ${rows.length} stocks.`, text: "That's a lot to keep an eye on." });
  else out.push({ id: "count", ok: true, title: `You own ${rows.length} stocks.`, text: "Enough to spread the risk, few enough to follow." });
  const read = rows.filter((r) => r.side !== null);
  const readV = read.reduce((n, r) => n + r.v, 0);
  if (readV / all >= 0.5) {
    const bear = pctOf(read.filter((r) => r.side === "bear").reduce((n, r) => n + r.v, 0), readV);
    out.push(bear >= 50 ? { id: "mood", ok: false, title: `${bear}% reads bear today.`, text: "That's of the stocks Tudumm has a reading for." } : { id: "mood", ok: true, title: `${bear}% reads bear today.`, text: "That's of the stocks Tudumm has a reading for." });
  }
  const deep = rows.filter((r) => r.avg > 0 && r.price / r.avg <= 0.75);
  if (deep.length) out.push({ id: "loss", ok: false, title: deep.length === 1 ? `${deep[0]!.symbol} is down ${Math.round((1 - deep[0]!.price / deep[0]!.avg) * 100)}% since you bought.` : `${deep.length} stocks are down 25% or more since you bought.`, text: `Check that your reason for owning ${deep.length === 1 ? "it" : "them"} still holds.` });
  return out;
}
