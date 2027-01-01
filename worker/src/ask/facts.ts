// Finds what a question is about and collects the true numbers for it. The AI only ever words these; it never looks anything up.
import { daySide, type Side } from "../engine/mood";
import { buildUniverse } from "../market/universe";
import { nseSessionOpen } from "../market/instruments";
import { moodChanges } from "../market/moods";
import { oppsView, sharesView } from "../market/opps";
import { segmentsView } from "../market/segments";
import type { MarketDb } from "../market/store";
import { NICKNAMES, notesFor } from "./knowledge";

export type Topic = "stock" | "market" | "picks" | "volume" | "volatility" | "fno" | "scan" | "movers" | "sectors" | "commodity" | "currency" | "changed" | "word" | "advice" | "unknown";
export interface Facts {
  topics: Topic[];
  /** Covered stocks the answer is about, shown as live cards. */
  symbols: string[];
  /** Plain sentences, most useful first. They are also the answer when the AI can't be used. */
  lines: string[];
  links: [label: string, to: string][];
  /** What to ask next. */
  next: string[];
}
type Inst = Awaited<ReturnType<typeof buildUniverse>>["instruments"][number];

const rs = (n: number, d = 2) => n.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n: number) => `${n < 0 ? "down" : n > 0 ? "up" : "unchanged,"} ${Math.abs(n).toFixed(2)}%`;
const WORD: Record<Side, string> = { bull: "Bull", neutral: "Neutral", bear: "Bear" };
const CHECK: Record<string, string> = { price: "trend", flow: "volume", derivatives: "futures and options", fundamentals: "value", context: "the wider market" };
const list = (n: string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);

export function readingOf(i: Inst) {
  const s = i.signal;
  const trade = s.status !== "sit_out";
  const out = s as { lean?: string | null; candidate?: string | null; sitOutReason?: string | null };
  const m = daySide({ decision: trade ? "trade" : "sit_out", direction: s.direction ?? null, lean: out.lean, candidate: out.candidate, sitOutReason: out.sitOutReason, layers: s.layers as Record<string, number | null> });
  const toward = trade ? s.direction : (out.lean ?? out.candidate);
  const ways = { up: [] as string[], down: [] as string[], flat: [] as string[], none: [] as string[] };
  for (const [k, raw] of Object.entries(s.layers as Record<string, number | null>)) {
    const v = raw === null || !toward ? null : toward === "SHORT" ? -raw : raw;
    ways[v === null ? "none" : v >= 15 ? "up" : v <= -15 ? "down" : "flat"].push(k === "flow" && v !== null && Math.abs(v) >= 15 ? `volume (${v > 0 ? "buyers" : "sellers"} are busier)` : (CHECK[k] ?? k));
  }
  return { m, ways };
}
/** Volume against its usual, as the volume check wrote it down. */
export const volumeTimes = (i: Inst): number | null => {
  if (i.signal.status !== "sit_out") return null; // an open consideration keeps the figures of the day it was published
  const t = /([\d.]+)× (?:its 20-day )?average/.exec((i.signal.layerDetail as Record<string, string>)?.flow ?? "");
  return t ? Number(t[1]) : null;
};
const vixOf = (all: Inst[]) => {
  for (const i of all) {
    if (i.signal.status !== "sit_out") continue;
    const v = /India VIX ([\d.]+) \(([+-]?[\d.]+)% over 5 sessions\)/.exec((i.signal.layerDetail as Record<string, string>)?.context ?? "");
    if (v) return { at: v[1]!, change: Number(v[2]) };
  }
  return null;
};
const money = (i: Inst) => (i.assetClass === "index" ? "" : "₹");

function stockLines(i: Inst, open: boolean): string[] {
  const out: string[] = [];
  const usable = i.price !== null && !(open && i.stale);
  out.push(usable ? `${i.symbol} (${i.name}) is at ${money(i)}${rs(i.price as number, i.decimals)}${i.changePct === null ? "" : `, ${pct(i.changePct)}`} ${open && i.freshness === "realtime" ? "today, live" : "at the last close"}.` : `I don't have a fresh price for ${i.symbol} (${i.name}) right now.`);
  const { m, ways } = readingOf(i);
  if (!m) out.push(`There isn't enough fresh data for a reading on ${i.symbol}.`);
  else {
    const parts = [ways.up.length && `Pointing up: ${list(ways.up)}.`, ways.down.length && `Pointing down: ${list(ways.down)}.`, ways.flat.length && `No clear side: ${list(ways.flat)}.`, ways.none.length && `No data: ${list(ways.none)}.`].filter(Boolean);
    out.push(`Its reading is ${m.strong ? "Strong " : ""}${m.strong ? WORD[m.side].toLowerCase() : WORD[m.side]}. ${parts.join(" ")}`);
  }
  const v = volumeTimes(i);
  if (v !== null) out.push(`At the last check, ${i.symbol}'s volume was ${v} times its usual.`);
  if (i.signal.status !== "sit_out") out.push(`An analyst has an open consideration on ${i.symbol}: a ${i.signal.direction === "SHORT" ? "Drop, for a falling price" : "Pick, for a rising price"}. Its prices are in the card.`);
  return out;
}

const RE: [Topic, RegExp][] = [
  ["advice", /\bshould i\b|\b(can|shall) i (buy|sell|invest|hold)|good (time|buy)|worth (buying|it)|sure.?shot|\btips?\b|will .*(go|rise|fall|double|reach|hit)|kharid(u|oon|na|lu)|bech(u|oon|na|du)|le lu|lena chahiye|predict|खरीद|ख़रीद|बेच|टिप/],
  ["picks", /hot|\bpicks?\b|best (stock|share)|top (stock|share)|strong(est)?|bullish (stock|share)|bearish (stock|share)|which (stock|share)|weak(est)?|kaun ?sa (stock|share)|suggest|recommend|for today|कौन सा|\bmomentum\b/],
  ["volume", /volume|most traded|heavily traded|unusual activity|वॉल्यूम/],
  ["volatility", /volatil|\bvix\b|nervous|calm|swing|expected move|risk(y|iest)|उतार/],
  ["fno", /\bf ?& ?o\b|\bfno\b|futures?|options?|\bpcr\b|put.?call|max.?pain|open interest|\boi\b|build.?up|expiry|strike/],
  ["scan", /opportunit|scan|nightly|near.*high|52.?week|breakout/],
  ["movers", /gain(er|ing)|los(er|ing)|mover|most (up|down)|falling (most|today)|rising (most|today)|up the most|down the most/],
  ["sectors", /sector|industry|\b(it|bank|banking|pharma|auto|metal|energy|oil|power|fmcg|cement|finance|telecom|defence|realty) (stocks?|sector|shares?)/],
  ["commodity", /\bgold\b|silver|crude|natural ?gas|copper|zinc|commodit|\bmcx\b|sona|chandi|सोना|चांदी/],
  ["currency", /dollar|usd ?inr|\brupee\b|currency|eur ?inr|\byen\b|pound|रुपय|डॉलर/],
  ["changed", /chang(ed|e) (mood|since|today)|what('s| is| has)? (new|changed)|flipped|turned (bull|bear)/],
  ["market", /\bmarkets?\b|nifty|sensex|today|aaj|bazaa?r|बाज़ार|बाजार|आज/],
];

/** Covered stocks named in the question. Whole words only, longest names first. */
export function findCovered(q: string, all: Pick<Inst, "symbol" | "name" | "aliases" | "assetClass">[]): string[] {
  const text = ` ${q.toLowerCase().replace(/[^\p{L}\p{M}\p{N}&]+/gu, " ").trim()} `;
  const hit = new Map<string, number>();
  const see = (name: string, symbol: string) => {
    const at = text.indexOf(` ${name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}&]+/gu, " ").trim()} `);
    if (at >= 0 && !hit.has(symbol)) hit.set(symbol, at);
  };
  for (const i of all) {
    for (const a of [i.symbol, i.name, ...(i.aliases ?? []).filter((a) => !/[.:]/.test(a))]) if (a.length > 1 && !(COMMON.has(a.toLowerCase()) && !q.includes(a))) see(a, i.symbol);
    const short = i.name.replace(/\s*\(.*?\)/g, "").replace(/ (industries|limited|ltd|company|corporation|enterprises|laboratories|technologies|services|motors?|india|bank|financial services)$/i, "");
    if (i.assetClass !== "index" && short !== i.name && short.length > 3 && !COMMON.has(short.toLowerCase())) see(short, i.symbol);
  }
  for (const [n, s] of Object.entries(NICKNAMES)) see(n, s);
  return [...hit].sort((a, b) => a[1] - b[1]).map(([s]) => s).slice(0, 3);
}
/** Names that are also everyday words: only a stock when typed in capitals. */
const COMMON = new Set(["eternal", "idea", "max", "state", "power", "oil", "gail", "it", "itc ", "state bank of", "the", "coal", "bank", "indian", "tata", "bajaj", "adani", "hindustan", "bharat", "global"]);

export interface Asked { q: string; page?: string | null; before?: string[] }
export async function collect(db: MarketDb, a: Asked, full: boolean, now = Date.now()): Promise<Facts> {
  const q = a.q.toLowerCase();
  const open = nseSessionOpen(now);
  const uni = await buildUniverse(db, now, true);
  const all = uni.instruments;
  const by = new Map(all.map((i) => [i.symbol, i]));
  let symbols = findCovered(a.q, all);
  const notes = notesFor(q);
  let topics = RE.filter(([, re]) => re.test(q)).map(([t]) => t);
  // a language without its own words here still gets today's market to talk about
  if (!topics.length && !symbols.length && /[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/u.test(q)) topics = ["market"];
  // "today" alone isn't a question about the market when something more exact was asked
  if (topics.length > 1 && topics.some((t) => t !== "market" && t !== "advice") && !/\bmarkets?\b|sensex|bazaa?r|बाज़ार|बाजार/.test(q)) topics = topics.filter((t) => t !== "market");
  if (topics.includes("sectors")) topics = topics.filter((t) => t !== "picks");
  const f: Facts = { topics, symbols: [], lines: [], links: [], next: [] };

  // a share outside the covered list: the nightly file has its close
  let far: [string, string, number, number, number | null] | null = null;
  const asksOne = !topics.some((t) => ["picks", "volume", "volatility", "scan", "movers", "sectors", "commodity", "currency", "changed"].includes(t));
  if (!symbols.length && asksOne && (!notes.length || /price|bhav|भाव/.test(q))) {
    const words = a.q.replace(/[^\p{L}\p{N}& -]+/gu, " ").split(/\s+/).filter(Boolean);
    const flat = ` ${words.join(" ").toLowerCase()} `;
    const { date, rows } = await sharesView(db);
    far = (rows.find((r) => words.includes(r[0])) ?? rows.find((r) => r[1].length > 4 && flat.includes(` ${r[1].toLowerCase().replace(/\s*\(.*?\)/g, "").replace(/ (limited|ltd|india)$/, "")} `)) ?? null) as typeof far;
    if (far) f.lines.push(`${far[0]} (${far[1]}) closed at ₹${rs(far[2])}, ${pct(far[3])} that day (${date}).${far[4] === null ? "" : far[4] ? " Its longer trend is up." : " Its longer trend isn't up."} Tudumm doesn't follow it live, so there's no reading for it.`);
  }
  // "what about its volume?" carries on with the stock they were on
  const refers = /\b(it|its|this|that|same|iska|isko|iske|yeh?|uska)\b|इसका|इसे|यह/.test(q);
  if (!symbols.length && !far && (refers || topics.includes("advice") || !topics.length) && !notes.length) {
    const last = a.before?.find((s) => by.has(s)) ?? (a.page && by.has(a.page) ? a.page : null);
    if (last) symbols = [last];
  } else if (!symbols.length && !far && refers && a.page && by.has(a.page) && !topics.includes("market")) symbols = [a.page];

  const has = (t: Topic) => topics.includes(t);
  if (has("advice")) f.lines.push("I can't tell you whether to buy or sell. That choice is yours, and nobody knows where a price goes next. Here's what the data shows.");
  for (const s of symbols) {
    f.lines.push(...stockLines(by.get(s)!, open));
    if (has("volume") && volumeTimes(by.get(s)!) === null) f.lines.push(`I don't have a figure for how ${s}'s volume compares with its usual.`);
    f.symbols.push(s);
  }
  for (const n of notes) {
    f.lines.push(n.text);
    if (n.link) f.links.push(n.link);
  }
  const one = symbols.length > 0;
  const stocks = all.filter((i) => i.assetClass !== "index");
  const scored = () => stocks.map((i) => ({ i, m: readingOf(i).m })).filter((x) => x.m).map((x) => ({ s: x.i.symbol, i: x.i, side: x.m!.side, score: x.m!.score }));
  const top = (side: Side, n = 4) => scored().filter((x) => x.side === side).sort((p, r) => Math.abs(r.score) - Math.abs(p.score)).slice(0, n).map((x) => x.s);

  if (!one && !far && !notes.length && (has("picks") || (has("advice") && !has("market")))) {
    const [b, d] = [top("bull"), top("bear")];
    if (b.length) f.lines.push(`The strongest bull readings are ${list(b)}.`);
    if (d.length) f.lines.push(`The strongest bear readings are ${list(d)}.`);
    const live = all.filter((i) => i.signal.status !== "sit_out").map((i) => i.symbol);
    f.lines.push(live.length ? `Analysts have open considerations on ${list(live.slice(0, 5))}.` : "No analyst consideration is open right now.");
    f.symbols.push(...live.slice(0, 2), ...b.slice(0, 3));
    f.links.push(["See every mood", "/app"]);
    topics = [...topics, "picks"];
  }
  if (has("scan") || (has("picks") && !one)) {
    const o = await oppsView(db, full, now);
    if (o.available) {
      f.lines.push(`The nightly scan of ${o.date} tested ${rs(o.scanned, 0)} shares and ${o.funnel.listed} passed every test. ${full ? "The most traded are" : "The most traded five are"} ${list(o.rows.slice(0, 5).map((r) => r.symbol))}. It's a list to research, not advice to buy.`);
      f.links.push(["Open Opportunities", "/app/opportunities"]);
    } else if (has("scan")) f.lines.push("The nightly scan hasn't arrived yet.");
  }
  if (has("volume") && !one && !notes.some((n) => n.id === "volume")) {
    const v = stocks.map((i) => ({ i, v: volumeTimes(i) })).filter((x) => x.v !== null && x.v > 1).sort((p, r) => r.v! - p.v!).slice(0, 5);
    f.lines.push(v.length ? `Compared with their usual volume at the last check, the busiest were ${list(v.map((x) => `${x.i.symbol} at ${x.v} times`))}.` : "No stock had more volume than usual at the last check.");
    f.symbols.push(...v.slice(0, 3).map((x) => x.i.symbol));
  }
  if (has("volatility") || (has("market") && !one)) {
    const v = vixOf(all);
    if (v) f.lines.push(`India VIX, which shows how big a move the market expects, was ${v.at} at the last check, ${v.change < 0 ? "down" : "up"} ${Math.abs(v.change)}% over 5 trading days. It says how big a move option traders expect, not which way. As a rule of thumb, below 15 is calm and above 20 is nervous.`);
  }
  if (has("fno") || has("volatility")) {
    const seg = await segmentsView(db, now);
    const live = seg.fno.filter((x) => !x.expired);
    if (one || has("fno"))
      for (const s of one ? symbols : ["NIFTY", "BANKNIFTY"]) {
        const x = live.find((y) => y.symbol === s);
        if (x) f.lines.push([`${s} futures and options:`, x.future && `future at ${rs(x.future.price)},`, x.buildUp && `${x.buildUp.toLowerCase()},`, x.pcr !== null && `put-call ratio ${x.pcr},`, x.maxPain !== null && `max pain ${rs(x.maxPain, 0)},`, x.ivAtm !== null && `expected yearly move ${x.ivAtm}%,`, `lot size ${x.lotSize}.`].filter(Boolean).join(" "));
      }
    if (has("volatility") && !one) {
      const w = live.filter((x) => x.ivAtm !== null).sort((p, r) => r.ivAtm! - p.ivAtm!);
      if (w.length > 5) {
        f.lines.push(`Options expect the biggest moves, up or down, in ${list(w.slice(0, 4).map((x) => x.symbol))}, and the smallest in ${list(w.slice(-3).map((x) => x.symbol))}.`);
        if (/stock|share/.test(q)) f.symbols.push(...w.slice(0, 3).map((x) => x.symbol));
      }
    }
    if (has("fno")) f.links.push(["Open Futures & Options", "/app/segments?segment=fno"]);
  }
  if (has("movers")) {
    const m = stocks.filter((i) => i.changePct !== null && !(open && i.stale)).sort((p, r) => r.changePct! - p.changePct!);
    if (m.length > 5) {
      const say = (x: Inst[]) => list(x.map((i) => `${i.symbol} ${pct(i.changePct!)}`));
      f.lines.push(`Of the ${m.length} stocks Tudumm follows live, the biggest rises ${open ? "today" : "at the last close"} are ${say(m.slice(0, 3))}. The biggest falls are ${say(m.slice(-3).reverse())}.`);
      f.symbols.push(m[0]!.symbol, m[m.length - 1]!.symbol);
    }
  }
  if (has("sectors")) {
    const g = new Map<string, number[]>();
    for (const x of scored()) g.set(x.i.sector ?? "Other", [...(g.get(x.i.sector ?? "Other") ?? []), x.score]);
    const r = [...g].filter(([, v]) => v.length > 1).map(([n, v]) => ({ n, s: v.reduce((p, c) => p + c, 0) / v.length })).sort((p, c) => c.s - p.s);
    const named = [...g.keys()].find((n) => new RegExp(`\\b${n.toLowerCase().split(/[ &/]/)[0]!.replace(/s$/, "").replace(/[^a-z]/g, "")}(s|ing)?\\b`).test(q));
    if (named) {
      const of = scored().filter((x) => x.i.sector === named).sort((p, c) => c.score - p.score);
      const say = (k: Side) => of.filter((x) => x.side === k).map((x) => x.s);
      for (const k of ["bull", "neutral", "bear"] as const) if (say(k).length) f.lines.push(`In ${named}, ${list(say(k).slice(0, 6))} ${say(k).length === 1 ? "reads" : "read"} ${k}.`);
      f.symbols.push(...of.slice(0, 2).map((x) => x.s), ...of.slice(-1).map((x) => x.s));
    } else if (r.length > 3) f.lines.push(`By sector, the most bullish are ${list(r.slice(0, 2).map((x) => x.n))}, and the most bearish are ${list(r.slice(-2).map((x) => x.n))}.`);
    f.links.push(["See each sector", "/app"]);
  }
  for (const kind of ["commodity", "currency"] as const)
    if (has(kind)) {
      const seg = (await segmentsView(db, now))[kind];
      const want = seg.items.filter((x) => q.replace(/\s/g, "").includes(x.symbol.toLowerCase()) || q.includes(x.name.toLowerCase().split(" ")[0]!));
      const show = (want.length ? want : seg.items).slice(0, 4);
      const ok = show.length && (!seg.open || seg.live);
      f.lines.push(ok ? `${seg.live ? "Live now" : "At the last close"}: ${list(show.map((x) => `${x.name} ${rs(x.price, x.decimals)}${x.changePct === null ? "" : ` (${pct(x.changePct)})`}`))}.` : `I don't have fresh ${kind} prices right now.`);
      f.links.push([kind === "commodity" ? "Open Commodity" : "Open Currency", `/app/segments?segment=${kind}`]);
    }
  if (has("changed")) {
    const { changes } = await moodChanges(db, now);
    f.lines.push(changes.length ? `The latest mood changes: ${list(changes.slice(0, 4).map((c) => `${c.symbol} from ${WORD[c.from as Side]} to ${WORD[c.to as Side]} on ${c.day}`))}.` : "I've only just started keeping daily moods, so there are no changes to show yet.");
  }
  if ((has("market") && !one && !notes.length) || (has("volatility") && !f.lines.length)) {
    const s = scored();
    const n = (k: Side) => s.filter((x) => x.side === k).length;
    const idx = ["NIFTY", "BANKNIFTY"].map((x) => by.get(x)).filter((x): x is Inst => !!x);
    f.lines.unshift(...idx.slice(0, has("market") ? 2 : 1).map((i) => stockLines(i, open)[0]!), `Of ${s.length} stocks, ${n("bull")} read bull, ${n("neutral")} neutral and ${n("bear")} bear.`);
    f.symbols.push("NIFTY");
    f.links.push(["See every mood", "/app"]);
  }
  f.symbols = [...new Set(f.symbols)].filter((s) => by.has(s)).slice(0, 4);
  f.links = [...new Map(f.links.map((l) => [l[1], l])).values()].slice(0, 2);
  f.topics = [...new Set<Topic>(one || far ? ["stock", ...topics] : notes.length ? ["word", ...topics] : topics.length ? topics : ["unknown"])];
  f.next = one
    ? [`What would hurt ${symbols[0]}?`.replace("What would hurt", "What points down for"), `${symbols[0]} futures and options`, "How is the market today?"]
    : notes.length ? ["How is the market today?", "Which stocks look strongest?"] : ["Which stocks look strongest?", "Where is volume unusual?", "How nervous is the market?", "How is the market today?"].filter((x) => x.toLowerCase() !== q.trim()).slice(0, 3);
  if (!f.lines.length && f.topics[0] !== "unknown") f.lines.push("I don't have fresh numbers for that right now. Please try again in a minute.");
  if (!f.lines.length) {
    f.lines.push("I'm not sure what you mean. I only know the market and Tudumm: ask me about a stock, the market today, volume, volatility, futures and options, gold, or a word you'd like explained.");
    f.topics = ["unknown"];
  }
  return f;
}
