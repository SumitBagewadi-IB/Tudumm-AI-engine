// The public share, list, sector and market pages: plain sentences worked out from the day's closing prices.
import { BY_SYMBOL, INSTRUMENTS } from "../market/instruments";
import type { DaySnapshot, IndexSnapshot, ListId, ListRow, ListsSnapshot, SharePage } from "./data";
import { chart, chg, count, crore, cta, day, dayShort, esc, layout, price, rs, signed, stockPath, table, type Page } from "./html";

const ADVICE = "Not investment advice.";
const followed = (s: string) => BY_SYMBOL.get(s)?.assetClass === "equity";
const moved = (n: number, d = 2) => (n > 0 ? `rose ${signed(n, d).slice(1)}` : n < 0 ? `fell ${signed(n, d).slice(1)}` : "did not change");
const shareLink = (s: string, name: string) => `<a href="${stockPath(s)}">${esc(name)}<small>${esc(s)}</small></a>`;
const source = (date: string) => `<p class="s t2">Worked out from exchange closing prices of ${day(date)}. Past prices are adjusted for share splits and bonus shares; dividends are not added.</p>`;

/* ---------- one share ---------- */
type Trend = "up" | "down" | "mixed" | "new";
export function trendOf(x: SharePage): Trend {
  const [, m50, m200] = x.avg;
  if (m50 === null || m200 === null) return "new";
  return x.c > m50 && m50 > m200 ? "up" : x.c < m50 && m50 < m200 ? "down" : "mixed";
}
/** How far the price usually travels in a day. The cut-offs split the traded shares into thirds (1 Jan 2027). */
export const swingWord = (p: number): "small" | "medium" | "large" => (p < 3 ? "small" : p < 3.8 ? "medium" : "large");

export function sharePage(x: SharePage, date: string, origin: string): string {
  const n = esc(x.name);
  const live = followed(x.symbol);
  const [m20, m50, m200] = x.avg;
  const t = trendOf(x);
  const year = x.span >= 240 ? "52-week" : `${x.span}-session`;
  const off = (1 - x.c / x.high[0]) * 100;
  const above = (x.c / x.low[0] - 1) * 100;
  const avgs = ([[20, m20], [50, m50], [200, m200]] as const).filter((a): a is readonly [20 | 50 | 200, number] => a[1] !== null);
  const over = avgs.filter(([, v]) => x.c > v).map(([d]) => `${d}-day`);
  const under = avgs.filter(([, v]) => x.c <= v).map(([d]) => `${d}-day`);
  const and = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : (a[0] ?? ""));
  const trendText = {
    up: `The trend is up. The price is above its 50-day average, and the 50-day average is above the 200-day average.`,
    down: `The trend is down. The price is below its 50-day average, and the 50-day average is below the 200-day average.`,
    mixed: `There is no clear trend. The price and its 50-day and 200-day averages don't line up in one direction.`,
    new: `${n} has too short a price history here to judge a long-term trend.`,
  }[t];
  const periods = ["1 week", "1 month", "3 months", "6 months", "1 year"];
  const six = x.returns[3];
  const yr = x.returns[4];
  const sector = BY_SYMBOL.get(x.symbol)?.sector;
  const body = `<h1>${n} share price</h1><p class="t2">NSE: ${esc(x.symbol)}${live && sector ? ` · ${esc(sector)}` : ""}</p>
<div class="px">${rs(x.c)}</div><p>${chg(x.changePct)} on the day · closing price of <time datetime="${date}">${day(date)}</time></p>
<p class="lead">${n} closed at ${rs(x.c)} on ${day(date)}. It ${moved(x.changePct)} that day${yr !== null ? ` and is ${yr === 0 ? "unchanged" : `${yr > 0 ? "up" : "down"} ${signed(yr, 1).slice(1)}`} over the past year` : six !== null ? ` and is ${six >= 0 ? "up" : "down"} ${signed(six, 1).slice(1)} over six months` : ""}. ${off < 0.05 ? `It is at its ${year} high.` : `It is ${off.toFixed(1)}% below its ${year} high of ${rs(x.high[0])}.`}</p>
${chart(x.weekly, x.weeklyFrom, date, x.name, m200)}
<div class="g"><div><span>Open</span><b>${rs(x.o)}</b></div><div><span>Day's high</span><b>${rs(x.h)}</b></div><div><span>Day's low</span><b>${rs(x.l)}</b></div><div><span>${year} high</span><b>${rs(x.high[0])}</b><span>${dayShort(x.high[1])}</span></div><div><span>${year} low</span><b>${rs(x.low[0])}</b><span>${dayShort(x.low[1])}</span></div><div><span>Shares traded</span><b>${count(x.volume)}</b><span>worth ${crore(x.valueCr)}</span></div></div>
${live ? cta(`See ${esc(x.symbol)} live`, `The live price, a full chart, futures and options, and Tudumm's five checks for and against ${n}, with the reasons.`, [[`/app/i/${encodeURIComponent(x.symbol)}`, "Open the live page"], ["/app/size", "How many shares fit my budget?"]]) : ""}
${cta(`Try ${n} without risking money`, `Buy it with pretend money at the real price, set a price to sell at, and see what happens. Free.`, [[`/app/practice?symbol=${encodeURIComponent(x.symbol)}`, "Practise with this share"]])}
<h2>Is ${n} going up or down?</h2><p>${trendText}</p>${avgs.length ? `<p>At ${rs(x.c)}, it is ${over.length ? `above its ${and(over)} average${over.length > 1 ? "s" : ""}` : ""}${over.length && under.length ? " and " : ""}${under.length ? `below its ${and(under)} average${under.length > 1 ? "s" : ""}` : ""}.</p>${table(["Average closing price", "₹", "Price against it"], avgs.map(([d, v]) => [`${d} trading days`, price(v), chg((x.c / v - 1) * 100, 1)]))}` : ""}
<h2>How has ${n} done against other shares?</h2>${table(["Period", "Change"], periods.flatMap((p, i) => (x.returns[i] === null ? [] : [[p, chg(x.returns[i] as number, 1)]])))}${x.rank[0] !== null ? `<p>Over six months it did better than ${x.rank[0]}% of the shares Tudumm compares${x.rank[1] !== null ? `, and over a year better than ${x.rank[1]}%` : ""}. Only shares with at least ₹1 crore of trading a day are compared.</p>` : ""}
<h2>What are the ${year} high and low of ${n}?</h2><p>The highest price was ${rs(x.high[0])} on ${day(x.high[1])} and the lowest was ${rs(x.low[0])} on ${day(x.low[1])}. The latest close is ${off.toFixed(1)}% below the high and ${above.toFixed(1)}% above the low.</p>
${x.swingPct !== null ? `<h2>How much does ${n} move in a day?</h2><p>On a usual day the price travels about ${x.swingPct.toFixed(1)}%, or ${rs((x.c * x.swingPct) / 100)} a share, between its high and low, counting any jump from the day before. That is a ${swingWord(x.swingPct)} daily swing for an Indian share. For 100 shares that is about ₹${count(x.c * x.swingPct)} in a day, and more on a bad one.</p>` : ""}
${x.volumeX !== null && x.avgValueCr !== null ? `<h2>Was trading busy?</h2><p>${count(x.volume)} shares changed hands on ${day(date)}, ${x.volumeX >= 1.5 ? `${x.volumeX.toFixed(1)} times the usual number` : x.volumeX <= 0.6 ? `well below the usual number (${Math.round(x.volumeX * 100)}% of it)` : "about the usual number"}. On an average day ${crore(x.avgValueCr)} of ${n} is traded.</p>` : ""}
<h2>${n}: recent closing prices</h2>${table(["Date", "Open", "High", "Low", "Close", "Shares traded"], x.days.map((d) => [dayShort(d[0]), ...d.slice(1, 5).map((v) => price(v as number)), count(d[5])]))}
${x.like.length ? `<h2>Shares that move most like ${n}</h2><p>Over six months, these had the most similar daily moves. Owning several of them spreads your risk less than it seems.</p><ul class="ls">${x.like.map(([s, nm, r]) => `<li><a href="${stockPath(s)}">${esc(nm)}<small>${esc(s)} · ${r >= 0.6 ? "very similar" : r >= 0.5 ? "similar" : "fairly similar"}</small></a></li>`).join("")}</ul>` : ""}
${live ? "" : cta("Which shares pass tonight's test?", "After every close Tudumm tests each NSE share for trend, strength and trading. The first five that pass are free to see, with the reasons.", [["/app/opportunities", "See today's list"]])}
<h2>Useful next</h2><ul><li><a href="/learn/stop-loss">How to set a stop-loss</a></li><li><a href="/learn/200-day-moving-average">What the 200-day average tells you</a></li><li><a href="/learn/share-trading-charges">What it costs to buy and sell shares</a></li>${live && sector && sectorSlugs().has(sector) ? `<li><a href="/sectors/${sectorSlug(sector)}">Other ${esc(SECTORS[sector] ?? sector)} shares</a></li>` : ""}</ul>${source(date)}`;
  const facts = `Closed at ${rs(x.c)} on ${dayShort(date)} (${signed(x.changePct)}).`;
  return layout({
    path: stockPath(x.symbol), title: `${x.name} share price: trend, ${year} high and low (${x.symbol})`, description: `${x.name}: ${facts} ${year} high ${rs(x.high[0])}, low ${rs(x.low[0])}. Trend, averages and usual daily swing in plain words. ${ADVICE}`,
    crumbs: [{ name: "Shares", path: "/stocks" }, { name: x.name, path: stockPath(x.symbol) }], body, hidden: !x.full, ...(live ? { image: `i/${x.symbol}` } : {}),
    data: [{ "@type": "WebPage", name: `${x.name} share price`, url: origin + stockPath(x.symbol), dateModified: date, about: { "@type": "Corporation", name: x.name, tickerSymbol: `NSE:${x.symbol}` } }],
  }, origin);
}

/* ---------- all shares ---------- */
export const letterOf = (name: string): string => (/^[A-Z]/i.test(name) ? (name[0] as string).toUpperCase() : "0-9");
const letters = (x: IndexSnapshot) => [...new Set(x.rows.map((r) => letterOf(r[1])))].sort();
const az = (x: IndexSnapshot) => `<nav class="az" aria-label="Shares by first letter">${letters(x).map((l) => `<a href="/stocks/all/${l}">${l}</a>`).join("")}</nav>`;
const rowsOf = (rows: IndexSnapshot["rows"]) => table(["Share", "Close ₹", "Day"], rows.map((r) => [shareLink(r[0], r[1]), price(r[2]), chg(r[3])]));

export function stocksHub(x: IndexSnapshot, origin: string): string {
  return layout({
    path: "/stocks", title: "Share prices: every actively traded NSE share, explained · Tudumm", description: `Closing price, trend, 52-week high and low and usual daily swing of ${count(x.rows.length)} NSE shares, in plain words. ${ADVICE}`, crumbs: [{ name: "Shares", path: "/stocks" }], image: "segments",
    body: `<h1>Share prices, explained</h1><p class="lead">${count(x.rows.length)} NSE shares, each with its closing price, trend, 52-week high and low, and how much it usually moves in a day. Updated after every trading day.</p><h2>Find a share by its first letter</h2>${az(x)}<h2>The 100 most traded shares</h2><p class="t2">Closing prices of ${day(x.date)}.</p>${rowsOf(x.rows.slice(0, 100))}<p><a href="/lists">See today's gainers, losers, 52-week highs and more</a></p>${source(x.date)}`,
  }, origin);
}
export function letterPage(x: IndexSnapshot, letter: string, origin: string): string | null {
  const rows = x.rows.filter((r) => letterOf(r[1]) === letter).sort((a, b) => a[1].localeCompare(b[1]));
  if (!rows.length) return null;
  const what = letter === "0-9" ? "with a number" : `with ${letter}`;
  return layout({
    path: `/stocks/all/${letter}`, title: `NSE shares starting ${what}: closing prices · Tudumm`, description: `${rows.length} NSE shares whose names start ${what}, with the latest closing price of each and a page that explains its trend. ${ADVICE}`, crumbs: [{ name: "Shares", path: "/stocks" }, { name: letter, path: `/stocks/all/${letter}` }],
    body: `<h1>Shares starting ${what}</h1><p>${rows.length} shares. Closing prices of ${day(x.date)}.</p>${az(x)}${rowsOf(rows)}`,
  }, origin);
}

/* ---------- lists ---------- */
interface ListText { name: string; title: string; about: string; care: string; col: string; value: (v: number) => string }
const turnover = (v: number) => count(v);
export const LISTS: Record<ListId, ListText> = {
  "top-gainers": { name: "Top gainers", title: "Top gainers today on NSE", about: "The shares that rose most on the day, biggest rise first.", care: "A big one-day rise often follows news or a result. Some of it is commonly given back in the days after, so find out why it rose before you buy.", col: "Traded, ₹ crore", value: turnover },
  "top-losers": { name: "Top losers", title: "Top losers today on NSE", about: "The shares that fell most on the day, biggest fall first.", care: "A share that has fallen a lot is not cheap because of that. It can keep falling. Check what happened first.", col: "Traded, ₹ crore", value: turnover },
  "most-traded": { name: "Most traded", title: "Most traded shares today on NSE", about: "The shares with the most money traded on the day.", care: "Heavily traded shares are easier to buy and sell near the price you see. It says nothing about which way they will go.", col: "Traded, ₹ crore", value: turnover },
  "52-week-high": { name: "52-week highs", title: "Shares at a 52-week high today", about: "The shares that reached their highest price in about a year, most traded first.", care: "At a new high, nearly everyone who bought in the past year is in profit. It can also come just before a fall: decide your stop-loss before you buy.", col: "1-year change", value: (v) => chg(v, 1) },
  "52-week-low": { name: "52-week lows", title: "Shares at a 52-week low today", about: "The shares that reached their lowest price in about a year, most traded first.", care: "Most shares at a new low got there for a reason. A low price is not a floor.", col: "1-year change", value: (v) => chg(v, 1) },
  "unusual-volume": { name: "Unusually busy", title: "Shares with unusually high volume today", about: "The shares where at least twice the usual number changed hands, compared with the 20 trading days before.", care: "Unusual trading shows that something drew attention. It doesn't show whether it was good or bad news: look at the day's price move with it.", col: "Times usual", value: (v) => `${v.toFixed(1)}×` },
  "crossed-200-day-average": { name: "Crossed the 200-day average", title: "Shares that just moved above their 200-day average", about: "The shares now above their 200-day average price that were below it five trading days ago.", care: "Many people read this as a long-term trend turning up. It fails often, above all in a market that is going sideways.", col: "Above it by", value: (v) => chg(v, 1) },
  "falling-trend": { name: "Falling trend", title: "Weak shares: NSE shares in a falling trend", about: "The shares below their 50-day average, with that average falling and below the 200-day average. Biggest six-month fall first.", care: "If you own one of these, this is a good moment to read why it is falling. Buying one is a decision to go against the trend.", col: "6-month change", value: (v) => chg(v, 1) },
  "calmest-shares": { name: "Calmest shares", title: "Low-volatility shares: the NSE shares that move least in a day", about: "The shares whose price usually travels least in a day, calmest first, judged on the past three months.", care: "A small daily swing means smaller everyday ups and downs. It doesn't protect you from a slow fall or a sudden shock.", col: "Usual daily swing", value: (v) => `${v.toFixed(1)}%` },
};
const listCrumb = { name: "Lists", path: "/lists" };
export const isList = (x: string): x is ListId => Object.hasOwn(LISTS, x);

export function listPage(x: ListsSnapshot, id: ListId, origin: string): string {
  const t = LISTS[id];
  const l = x.lists[id];
  const ranked = id === "calmest-shares" || id === "most-traded";
  const table2 = l.rows.length ? table(["Share", "Close ₹", "Day", t.col], l.rows.map((r) => [shareLink(r[0], r[1]), price(r[2]), chg(r[3]), t.value(r[4])])) : `<p>No share met this test on ${day(x.date)}. That happens on quiet days.</p>`;
  return layout({
    path: `/lists/${id}`, title: `${t.title} (${dayShort(x.date)})`, description: `${t.about} ${l.rows.length ? `On ${dayShort(x.date)}: ${l.rows.slice(0, 3).map((r) => r[1]).join(", ")}${l.total > 3 ? " and more" : ""}. ` : ""}${ADVICE}`, crumbs: [listCrumb, { name: t.name, path: `/lists/${id}` }], image: "opportunities",
    body: `<h1>${t.title}</h1><p class="lead">${t.about} Closing prices of <time datetime="${x.date}">${day(x.date)}</time>.</p>${!ranked && l.total ? `<p>${count(l.total)} of ${count(x.from)} shares met this test${l.total > l.rows.length ? `. The first ${l.rows.length} are shown` : ""}.</p>` : ""}${table2}<h2>Before you act on this list</h2><p>${t.care}</p><p>Only shares with at least ₹5 crore of trading on an average day and a price of ₹20 or more are included, because thinly traded shares are hard to sell and easy to push around.</p>${cta("See which of these pass the full test", "Tudumm tests every NSE share each evening for trend, strength and trading, and shows the reasons.", [["/app/opportunities", "See today's list"], ["/app/size", "How many shares fit my budget?"]])}<h2>Other lists</h2>${listLinks(id)}${source(x.date)}`,
    data: l.rows.length ? [{ "@type": "ItemList", name: t.title, itemListElement: l.rows.slice(0, 20).map((r, i) => ({ "@type": "ListItem", position: i + 1, name: r[1], url: origin + stockPath(r[0]) })) }] : [],
  }, origin);
}
const listLinks = (skip?: ListId) => `<ul class="ls">${(Object.keys(LISTS) as ListId[]).filter((k) => k !== skip).map((k) => `<li><a href="/lists/${k}">${LISTS[k].name}</a></li>`).join("")}</ul>`;

export function listsHub(x: ListsSnapshot, origin: string): string {
  return layout({
    path: "/lists", title: "Stock lists: gainers, losers, 52-week highs and lows today · Tudumm", description: `Ready-made NSE share lists for ${dayShort(x.date)}: top gainers and losers, 52-week highs and lows, unusual volume, weak shares and the calmest ones. ${ADVICE}`, crumbs: [listCrumb], image: "opportunities",
    body: `<h1>Ready-made share lists</h1><p class="lead">Made after every trading day from ${count(x.from)} well-traded NSE shares. These are for ${day(x.date)}.</p>${(Object.keys(LISTS) as ListId[]).map((k) => `<h2><a href="/lists/${k}">${LISTS[k].name}</a></h2><p>${LISTS[k].about}</p>${x.lists[k].rows.length ? `<p class="t2">First on the list: ${x.lists[k].rows.slice(0, 3).map((r) => `<a href="${stockPath(r[0])}">${esc(r[1])}</a>`).join(", ")}</p>` : ""}`).join("")}${source(x.date)}`,
  }, origin);
}

/* ---------- sectors ---------- */
/** How each sector is written inside a sentence: "bank shares". */
export const SECTORS: Record<string, string> = { Banks: "bank", IT: "IT", Energy: "energy and power", Industrials: "industrial", Finance: "finance", Auto: "auto", Pharma: "pharma", Consumer: "consumer", Metals: "metal" };
export const sectorSlug = (s: string): string => s.toLowerCase();
const bySector = (() => {
  const m = new Map<string, string[]>();
  for (const i of INSTRUMENTS) if (i.assetClass === "equity" && i.sector && SECTORS[i.sector]) m.set(i.sector, [...(m.get(i.sector) ?? []), i.symbol]);
  for (const [k, v] of m) if (v.length < 3) m.delete(k);
  return m;
})();
export const sectorSlugs = (): Map<string, string[]> => bySector;
const mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / (a.length || 1);

export function sectorsHub(x: ListsSnapshot, origin: string): string {
  const rows = [...bySector].map(([s, syms]) => {
    const has = x.sectors.filter((r) => syms.includes(r[0]));
    return { s, n: has.length, d: mean(has.map((r) => r[2])), six: mean(has.flatMap((r) => r[3] ?? [])), up: has.filter((r) => r[4] === 1).length };
  }).filter((r) => r.n > 0).sort((a, b) => b.d - a.d);
  return layout({
    path: "/sectors", title: "Sector performance today: banks, IT, auto, pharma and more · Tudumm", description: `How the large shares in each Indian sector moved on ${dayShort(x.date)} and over six months, and how many are in a rising trend. ${ADVICE}`, crumbs: [{ name: "Sectors", path: "/sectors" }], image: "segments",
    body: `<h1>How each sector is doing</h1><p class="lead">The average move of the large shares Tudumm follows in each sector, on ${day(x.date)}.</p>${table(["Sector", "Day", "6 months", "In a rising trend"], rows.map((r) => [`<a href="/sectors/${sectorSlug(r.s)}">${r.s}</a>`, chg(r.d), chg(r.six, 1), `${r.up} of ${r.n}`]))}<p>Each share counts equally, whatever its size, so these figures differ from the exchange's sector indices.</p>${source(x.date)}`,
  }, origin);
}
export function sectorPage(x: ListsSnapshot, slug: string, origin: string): string | null {
  const hit = [...bySector].find(([s]) => sectorSlug(s) === slug);
  if (!hit) return null;
  const [s, syms] = hit;
  const w = SECTORS[s] as string;
  const cap = (w[0] as string).toUpperCase() + w.slice(1);
  const rows = x.sectors.filter((r) => syms.includes(r[0])).sort((a, b) => b[2] - a[2]);
  if (!rows.length) return null;
  const avg = mean(rows.map((r) => r[2]));
  const [best, worst] = [rows[0], rows[rows.length - 1]] as [ListsSnapshot["sectors"][number], ListsSnapshot["sectors"][number]];
  const nm = (y: string) => BY_SYMBOL.get(y)?.name ?? y;
  return layout({
    path: `/sectors/${slug}`, title: `${cap} shares today: prices and trends of ${rows.length} large NSE shares · Tudumm`, description: `${cap} shares on ${dayShort(x.date)}: average move ${signed(avg)}. Prices, six-month change and trend for ${rows.slice(0, 3).map((r) => nm(r[0])).join(", ")} and more. ${ADVICE}`, crumbs: [{ name: "Sectors", path: "/sectors" }, { name: s, path: `/sectors/${slug}` }], image: "segments",
    body: `<h1>${cap} shares today</h1><p class="lead">On ${day(x.date)}, the ${rows.length} large ${w} shares Tudumm follows moved ${signed(avg)} on average. ${esc(nm(best[0]))} did best (${signed(best[2])}) and ${esc(nm(worst[0]))} did worst (${signed(worst[2])}).</p>${table(["Share", "Close ₹", "Day", "6 months", "Trend"], rows.map((r) => [shareLink(r[0], nm(r[0])), price(r[1]), chg(r[2]), chg(r[3], 1), r[4] === 1 ? "Rising" : r[4] === -1 ? "Falling" : "No clear trend"]))}<p>${rows.filter((r) => r[4] === 1).length} of ${rows.length} are in a rising trend: above their 50-day average, with that average above the 200-day one. This page covers large, heavily traded ${w} shares, not every one on the exchange.</p>${cta(`Compare ${w} shares side by side`, "Put up to four next to each other and see what each of Tudumm's checks shows.", [["/app/compare", "Compare shares"], ["/app", "See live readings"]])}<h2>Other sectors</h2><ul class="ls">${[...bySector.keys()].filter((k) => k !== s).map((k) => `<li><a href="/sectors/${sectorSlug(k)}">${k}</a></li>`).join("")}</ul>${source(x.date)}`,
  }, origin);
}

/* ---------- the market, day by day ---------- */
const indexName = (s: string) => BY_SYMBOL.get(s)?.name ?? s;
function mood(d: DaySnapshot): string {
  const [a, b] = [Math.max(d.up, d.down), Math.min(d.up, d.down)];
  const r = b > 0 ? a / b : a;
  if (r < 1.25) return `About as many shares rose (${count(d.up)}) as fell (${count(d.down)})`;
  const word = d.up > d.down ? ["rose", "fell"] : ["fell", "rose"];
  return `${count(a)} shares ${word[0]} and ${count(b)} ${word[1]}, ${r >= 1.75 ? `about ${Math.round(r)} to 1` : "a modest lead"}`;
}
const headline = (d: DaySnapshot) => {
  const n = d.indices.find((x) => x[0] === "NIFTY");
  return `${n ? `NIFTY 50 ${moved(n[2])} to close at ${price(n[1])}. ` : ""}${mood(d)}.`;
};
const indexCards = (d: DaySnapshot) => (d.indices.length ? `<div class="g f">${d.indices.map(([s, c, p]) => `<div><span>${esc(indexName(s))}</span><b>${price(c)}</b>${chg(p)}</div>`).join("")}</div>` : "");
const dayRows = (rows: ListRow[]) => table(["Share", "Close ₹", "Day", "Traded, ₹ crore"], rows.map((r) => [shareLink(r[0], r[1]), price(r[2]), chg(r[3]), count(r[4])]));
const breadth = (d: DaySnapshot) => `<p>Of ${count(d.from)} well-traded shares, ${d.above50Pct}% closed above their 50-day average and ${d.above200Pct}% above their 200-day average. ${d.above200Pct >= 60 ? "Most shares are in a long-term rise." : d.above200Pct <= 40 ? "Most shares are below their long-term average, so more of them are weak than strong." : "The market is split between strong and weak shares."} ${count(d.highs)} reached a 52-week high and ${count(d.lows)} a 52-week low.</p><p>${crore(d.valueCr)} of shares was traded${d.valueX !== null ? `, ${d.valueX >= 1.2 ? `${Math.round((d.valueX - 1) * 100)}% more than` : d.valueX <= 0.8 ? `${Math.round((1 - d.valueX) * 100)}% less than` : "about the same as"} the average of the 20 trading days before` : ""}.</p>`;
const sectorRows = (d: DaySnapshot) => (d.sectors.length ? `<h2>Sectors</h2><p>Average move of the large shares Tudumm follows in each.</p>${table(["Sector", "Day"], d.sectors.map(([s, p]) => [bySector.has(s) ? `<a href="/sectors/${sectorSlug(s)}">${esc(s)}</a>` : esc(s), chg(p)]))}` : "");
const marketCrumb = { name: "Market today", path: "/market" };

export function marketHub(d: DaySnapshot, dates: string[], origin: string): string {
  return layout({
    path: "/market", title: "Indian stock market today: NIFTY, gainers, losers and sectors · Tudumm", description: `${dayShort(d.date)}: ${headline(d)} Gainers, losers, sectors and how many shares are in a rising trend. ${ADVICE}`, crumbs: [marketCrumb], image: "momentum",
    body: `<h1>The Indian market, at the latest close</h1><p class="t2">Closing figures of <time datetime="${d.date}">${day(d.date)}</time></p><p class="lead">${headline(d)}</p>${indexCards(d)}<h2>How strong is the market?</h2>${breadth(d)}<p><a href="/market/${d.date}">Full summary of ${day(d.date)}: gainers, losers and most traded</a></p>${sectorRows(d)}${cta("See the market live", "Live prices, and which large shares read bull, neutral or bear right now, with the reasons.", [["/app", "Open Tudumm"], ["/lists", "See the lists"]])}<h2>Earlier days</h2><ul class="ls">${dates.map((x) => `<li><a href="/market/${x}">${day(x)}</a></li>`).join("")}</ul>${source(d.date)}`,
  }, origin);
}
export function dayPage(d: DaySnapshot, newer: string | null, older: string | null, origin: string): string {
  const title = `Stock market on ${day(d.date)}`;
  return layout({
    path: `/market/${d.date}`, title: `${title}: NIFTY, gainers and losers · Tudumm`, description: `${headline(d)} Top gainer ${d.gainers[0]?.[1] ?? "none"}, top loser ${d.losers[0]?.[1] ?? "none"}. ${ADVICE}`, crumbs: [marketCrumb, { name: dayShort(d.date), path: `/market/${d.date}` }], image: "momentum",
    body: `<h1>${title}</h1><p class="lead">${headline(d)}</p>${indexCards(d)}<h2>How strong was the market?</h2>${breadth(d)}<h2>Biggest gains</h2>${d.gainers.length ? dayRows(d.gainers) : "<p>No well-traded share rose.</p>"}<h2>Biggest falls</h2>${d.losers.length ? dayRows(d.losers) : "<p>No well-traded share fell.</p>"}<h2>Most traded</h2>${dayRows(d.traded)}${sectorRows(d)}<p>${older ? `<a href="/market/${older}">← ${day(older)}</a> ` : ""}${newer ? `<a href="/market/${newer}">${day(newer)} →</a>` : ""}</p>${source(d.date)}`,
    data: [{ "@type": "Article", headline: title, datePublished: d.date, dateModified: d.date, author: { "@type": "Organization", name: "Tudumm", url: origin }, publisher: { "@type": "Organization", name: "Tudumm", url: origin }, mainEntityOfPage: `${origin}/market/${d.date}`, image: `${origin}/og/momentum.png` }],
  }, origin);
}
export type { Page };
