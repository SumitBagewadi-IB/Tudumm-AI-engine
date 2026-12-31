// Search over everything a person can look up: tracked instruments, commodity and currency futures and
// every share in the nightly scan. Pure functions, so ranking can be tested without a browser.
export type Kind = "index" | "stock" | "commodity" | "currency" | "share";
export type Lean = "up" | "down" | "flat";

export interface Entry {
  key: string;
  kind: Kind;
  symbol: string;
  name: string;
  aliases: string[];
  sector: string | null;
  to: string | null;
  /** Change on the day in %; null when there is no current price. */
  pct: number | null;
  /** The price as shown, or null when there is no current one. */
  price: string | null;
  lean: Lean | null;
  leanLabel: string | null;
  call: { direction: "LONG" | "SHORT"; confidence: number } | null;
  /** On today's scan list, and whether today is its first day there. */
  listed: boolean;
  isNew: boolean;
  /** Has futures and options, and what their positions did ("Buyers adding"). */
  fno: boolean;
  buildUp: string | null;
  /** More traded first. Breaks ties between equally good matches. */
  weight: number;
}

/** What people call these instruments, beyond their symbol and company name. */
const NICK: Record<string, string> = {
  SBIN: "sbi state bank", BANKNIFTY: "bank nifty banknifty", FINNIFTY: "fin nifty", MIDCPNIFTY: "midcap nifty", NIFTY: "nifty50 nifty 50 index",
  RELIANCE: "ril jio", HDFCBANK: "hdfc", LT: "l&t larsen", BHARTIARTL: "airtel", ETERNAL: "zomato blinkit", PAYTM: "one97", INDIGO: "interglobe airlines",
  BAJFINANCE: "bajaj finance", BANKBARODA: "bob", KOTAKBANK: "kotak", HAL: "hindustan aeronautics", MARUTI: "suzuki msil", DRREDDY: "dr reddy reddys",
  "M&M": "m&m mahindra", HINDUNILVR: "hul", IDEA: "vodafone vi", LICI: "lic", NYKAA: "fsn", NAUKRI: "naukri info edge", DMART: "avenue supermarts", TITAN: "tanishq", JIOFIN: "jio financial", TRENT: "zudio westside", BEL: "bharat electronics", INFY: "infosys",
  CRUDEOIL: "crude oil petrol", NATURALGAS: "natgas natural gas", GOLD: "sona", SILVER: "chandi", COPPER: "tamba",
  USDINR: "usd inr dollar rupee dollar rate", EURINR: "eur inr euro rupee", GBPINR: "gbp inr pound sterling rupee", JPYINR: "jpy inr yen rupee",
  EURUSD: "eur usd euro dollar", GBPUSD: "gbp usd pound dollar cable", USDJPY: "usd jpy dollar yen",
};

export const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const squash = (s: string) => norm(s).replace(/ and /g, "").replace(/ /g, "");
const FILLER = new Set("the a an of in on for to me show find list all best today todays now stock stocks share shares price prices rate chart analysis trend live which what is are my ltd limited nse mcx".split(" "));

type Test = (e: Entry) => boolean;
interface Intent { say: string; test?: Test; sort?: (a: Entry, b: Entry) => number; fact?: "fno"; group: string }
const byPct = (dir: 1 | -1) => (a: Entry, b: Entry) => dir * ((a.pct ?? 0) - (b.pct ?? 0));
const sector = (name: string): Intent => ({ say: name, test: (e) => e.sector === name, group: "sector" });
const kind = (say: string, ...ks: Kind[]): Intent => ({ say, test: (e) => ks.includes(e.kind), group: "kind" });
const GAIN: Intent = { say: "Rising today", test: (e) => (e.pct ?? 0) > 0, sort: byPct(-1), group: "move" };
const LOSE: Intent = { say: "Falling today", test: (e) => (e.pct ?? 0) < 0, sort: byPct(1), group: "move" };
const UP: Intent = { say: "Trend up", test: (e) => e.lean === "up", group: "trend" };
const DOWN: Intent = { say: "Trend down", test: (e) => e.lean === "down", group: "trend" };
const FLAT: Intent = { say: "Sideways", test: (e) => e.lean === "flat", group: "trend" };
const LISTED: Intent = { say: "Passed the scan", test: (e) => e.listed, group: "list" };
const FNO: Intent = { say: "Futures & options", test: (e) => e.fno, fact: "fno", group: "fno" };

/** Longest phrases first, so "top losers" isn't read as "top". */
const INTENTS: [string, Intent][] = (
  [
    ["top gainers|biggest gainers|gainers|gainer|rising|going up|up today|top movers up", GAIN],
    ["top losers|biggest losers|losers|loser|falling|going down|down today", LOSE],
    ["uptrend|up trend|trending up|bullish|bulls|bull|strong", UP],
    ["downtrend|down trend|trending down|bearish|bear|bears|weak", DOWN],
    ["sideways|range|rangebound|flat|neutral", FLAT],
    ["open considerations|open consideration|considerations|consideration|open calls|open call|calls|signals|signal", { say: "Open considerations", test: (e) => !!e.call, group: "call" }],
    ["pick|buy considerations|buy calls|buy call|buy|long", { say: "Pick (buy)", test: (e) => e.call?.direction === "LONG", group: "call" }],
    ["drop|sell considerations|sell calls|sell call|sell|short", { say: "Drop (sell)", test: (e) => e.call?.direction === "SHORT", group: "call" }],
    ["hot picks|hot pick|top picks|picks|hot|opportunities|scan", LISTED],
    ["new picks|new today|new", { say: "New today", test: (e) => e.listed && e.isNew, group: "list" }],
    ["buyers adding|long build up|long buildup", { say: "Buyers adding", test: (e) => /buyers adding/i.test(e.buildUp ?? ""), fact: "fno", group: "fno" }],
    ["sellers adding|short build up|short buildup", { say: "Sellers adding", test: (e) => /sellers adding/i.test(e.buildUp ?? ""), fact: "fno", group: "fno" }],
    ["futures and options|f and o|fno|fo|futures|future|options|option|option chain|derivatives|pcr|put call ratio|put call|max pain|oi|open interest|iv", FNO],
    ["commodities|commodity|metals mcx", kind("Commodity", "commodity")],
    ["currencies|currency|forex|fx", kind("Currency", "currency")],
    ["indices|index|indexes", kind("Indices", "index")],
    ["banks|bank|banking", sector("Banks")],
    ["information technology|it sector|it|tech|software", sector("IT")],
    ["pharma|pharmaceuticals|healthcare", sector("Pharma")],
    ["auto|autos|automobile|cars", sector("Auto")],
    ["metals|metal|steel", sector("Metals")],
    ["energy|power|oil and gas", sector("Energy")],
    ["finance|financials|nbfc", sector("Finance")],
    ["telecom", sector("Telecom")],
    ["consumer|fmcg|retail", sector("Consumer")],
    ["industrials|industrial|infra|infrastructure|defence|defense", sector("Industrials")],
  ] as [string, Intent][]
)
  .flatMap(([ps, i]) => ps.split("|").map((p): [string, Intent] => [p, i]))
  .sort((a, b) => b[0].length - a[0].length);

export interface Query { text: string; intents: Intent[] }
export function parseQuery(q: string): Query {
  let rest = ` ${norm(q.replace(/^(nse|bse|mcx):/i, "").replace(/\.(ns|bo)\b/gi, ""))} `;
  const intents: Intent[] = [];
  for (const [p, i] of INTENTS) {
    if (!rest.includes(` ${p} `)) continue;
    rest = rest.replace(` ${p} `, " ");
    if (!intents.includes(i)) intents.push(i);
  }
  const words = rest.split(" ").filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w));
  return { text: kept.join(" "), intents };
}

/** Letters to add, drop, change or swap to turn a into b, or 9 once it passes max. */
export function typos(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return 9;
  let older: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let v = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, (older[j - 2] as number) + 1);
      cur.push(v);
    }
    if (Math.min(...cur) > max) return 9;
    older = prev;
    prev = cur;
  }
  return prev[b.length] as number;
}
const allowed = (len: number) => (len >= 8 ? 2 : len >= 4 ? 1 : 0);

export interface Indexed { e: Entry; sym: string; name: string; words: string[]; alias: string[]; initials: string }
export function buildIndex(entries: Entry[]): Indexed[] {
  return entries.map((e) => {
    const nick = NICK[e.symbol] ?? "";
    const name = norm(e.name);
    const words = name.split(" ").filter((w) => w !== "and");
    return {
      e, sym: squash(e.symbol), name, initials: `${words.map((w) => w[0]).join("")}l`, // the l of Limited: HUL, BHEL
      words: [...new Set([...words, ...norm(nick).split(" ")])].filter(Boolean),
      alias: [...new Set([...e.aliases, ...nick.split(" "), nick].map(squash))].filter(Boolean),
    };
  });
}

/** 0 = no match. The gaps between steps are wider than the most a tie-break can add. */
export function score(x: Indexed, text: string): number {
  const s = squash(text);
  if (!s) return 0;
  // "dollar" is the currency before it is Dollar Industries
  if (x.sym === s) return x.e.kind === "share" ? 94 : 100;
  if (x.alias.includes(s)) return 95;
  if (x.name === text) return 92;
  if (x.sym.startsWith(s)) return 85;
  if (x.name.startsWith(text)) return 80;
  const toks = text.split(" ");
  if (toks.every((t) => x.words.some((w) => w.startsWith(t)) || x.sym.startsWith(t))) return 70;
  if (s.length >= 3 && x.initials.startsWith(s)) return 60;
  if (s.length >= 3 && x.sym.includes(s)) return 50;
  if (s.length >= 4 && squash(x.name).includes(s)) return 45;
  if (allowed(s.length) && typos(s, x.sym, allowed(s.length)) <= allowed(s.length)) return 35;
  if (toks.every((t) => x.words.some((w) => w.startsWith(t) || (allowed(t.length) > 0 && (typos(t, w, allowed(t.length)) <= allowed(t.length) || typos(t, w.slice(0, t.length), 1) <= 1))))) return 30;
  return 0;
}

export interface Results {
  /** What the words were understood as, e.g. ["Banks", "Rising today"]. */
  understood: string[];
  /** One clear answer, shown with its details. */
  best: Entry | null;
  rows: Entry[];
  /** Nothing matched exactly; these are close spellings. */
  guess: boolean;
  /** Show futures and options facts next to each row. */
  fno: boolean;
}

export function search(index: Indexed[], raw: string, limit = 30): Results {
  const { text, intents } = parseQuery(raw);
  const tie = (a: Indexed, b: Indexed) => b.e.weight - a.e.weight;
  const names = (t: string) =>
    index.map((x) => ({ x, s: score(x, t) })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s || tie(a.x, b.x));
  const fno = intents.some((i) => i.fact === "fno");
  // the words as typed may simply be a name: "Power Finance", "Bank of Baroda". One word has to be exact:
  // "it" means the sector, not the start of ITC
  const whole = norm(raw);
  const asName = whole ? names(whole) : [];
  const strong = asName.filter((r) => r.s >= 70);
  const isName = !!strong[0] && strong[0].s >= (whole.includes(" ") ? 80 : 92);
  if (!intents.length || isName) {
    const hits = asName.length ? asName : names(text);
    const good = hits.filter((r) => r.s > 35);
    const list = good.length ? good : hits;
    const top = list[0];
    const clear = !!top && top.s >= 45 && (top.s >= 92 || list.length === 1 || top.s > (list[1]?.s ?? 0));
    return { understood: [], best: clear ? top.x.e : null, rows: list.map((r) => r.x.e).filter((e) => !clear || e !== top.x.e).slice(0, limit), guess: !!hits.length && !good.length, fno: false };
  }
  // "gold futures", "tcs pcr": one instrument and the fact asked about
  if (text) {
    const hits = names(text).filter((r) => r.s >= 30);
    const kept = hits.filter((r) => intents.every((i) => !i.test || i.test(r.x.e)));
    const list = kept.length ? kept : hits;
    const top = list[0];
    return { understood: kept.length ? intents.map((i) => i.say) : [], best: top?.x.e ?? null, rows: list.slice(1, limit).map((r) => r.x.e), guess: !!top && top.s <= 35, fno };
  }
  // same kind of filter twice widens ("banks it"); different kinds narrow ("banks rising")
  const groups = new Map<string, Intent[]>();
  for (const i of intents) groups.set(i.group, [...(groups.get(i.group) ?? []), i]);
  let rows = index.filter((x) => [...groups.values()].every((g) => g.some((i) => !i.test || i.test(x.e))));
  const sort = intents.find((i) => i.sort)?.sort;
  rows = rows.sort((a, b) => (sort ? sort(a.e, b.e) : 0) || tie(a, b));
  const out = rows.map((x) => x.e);
  for (const r of strong) if (!out.includes(r.x.e) && out.length < limit) out.push(r.x.e);
  return { understood: intents.map((i) => i.say), best: null, rows: out.slice(0, limit), guess: false, fno };
}
