// Answers the public pages that are written on the server: shares, lists, sectors, the market by day, and the guides.
import type { Env } from "../env";
import { d1Db, parseJson, readSnapshotsStmt, stmt, type MarketDb } from "../market/store";
import { DAY_PREFIX, INDEX_KEY, LISTS_KEY, shardOf, sharesKey, type DaySnapshot, type IndexSnapshot, type ListsSnapshot, type SharesPageSnapshot } from "./data";
import { guidePage, guidePaths, guidesHub, GUIDES_UPDATED } from "./guides";
import { stockPath } from "./html";
import { dayPage, isList, letterOf, letterPage, LISTS, listPage, listsHub, marketHub, sectorPage, sectorsHub, sectorSlug, sectorSlugs, sharePage, stocksHub } from "./pages";

const OURS = /^\/(stocks|lists|sectors|market|learn|hi)(\/|$)/;
export const isSitePath = (path: string): boolean => OURS.test(path);

/** A page, "none" when there is no such page, or "later" when tonight's data hasn't arrived yet. */
type Answer = string | "none" | "later" | { to: string };

async function read<T>(db: MarketDb, key: string): Promise<T | null> {
  const [rows] = await db.read([readSnapshotsStmt([key])]);
  return parseJson<T | null>(rows?.[0]?.json, null);
}
/** Days that have a summary, newest first. */
async function dayList(db: MarketDb, n: number): Promise<string[]> {
  const [rows] = await db.read([stmt("SELECT key FROM snapshots WHERE key >= ? AND key < ? ORDER BY key DESC LIMIT ?", DAY_PREFIX, `${DAY_PREFIX}~`, n)]);
  return (rows ?? []).map((r) => String(r.key).slice(DAY_PREFIX.length));
}

export async function renderSite(db: MarketDb, path: string, origin: string): Promise<Answer> {
  const [, top, a, b, ...rest] = path.split("/");
  if (rest.length) return "none";
  if (top === "hi") return a === undefined ? { to: "/hi/learn" } : a !== "learn" ? "none" : b === undefined ? guidesHub("hi", origin) : (guidePage("hi", b, origin) ?? "none");
  if (top === "learn") return b !== undefined ? "none" : a === undefined ? guidesHub("en", origin) : (guidePage("en", a, origin) ?? "none");
  if (top === "stocks") {
    if (a === undefined || (a === "all" && b !== undefined)) {
      const x = await read<IndexSnapshot>(db, INDEX_KEY);
      return !x ? "later" : a === undefined ? stocksHub(x, origin) : (letterPage(x, b as string, origin) ?? "none");
    }
    if (b !== undefined) return "none";
    let sym: string;
    try {
      sym = decodeURIComponent(a);
    } catch {
      return "none";
    }
    if (!/^[A-Za-z0-9&-]{1,20}$/.test(sym)) return "none";
    // one address per share, however it was typed
    if (stockPath(sym.toUpperCase()) !== path) return { to: stockPath(sym.toUpperCase()) };
    const x = await read<SharesPageSnapshot>(db, sharesKey(shardOf(sym)));
    const row = x?.rows.find((r) => r.symbol === sym);
    return !x ? "later" : row ? sharePage(row, x.date, origin) : "none";
  }
  if (b !== undefined) return "none";
  if (top === "market") {
    if (a === undefined) {
      const dates = await dayList(db, 60);
      const d = dates[0] ? await read<DaySnapshot>(db, DAY_PREFIX + dates[0]) : null;
      return d ? marketHub(d, dates, origin) : "later";
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a)) return "none";
    const [d, near] = await Promise.all([
      read<DaySnapshot>(db, DAY_PREFIX + a),
      db.read([stmt("SELECT key FROM snapshots WHERE key > ? AND key < ? ORDER BY key LIMIT 1", DAY_PREFIX + a, `${DAY_PREFIX}~`), stmt("SELECT key FROM snapshots WHERE key >= ? AND key < ? ORDER BY key DESC LIMIT 1", DAY_PREFIX, DAY_PREFIX + a)]),
    ]);
    const key = (i: number) => (near[i]?.[0] ? String(near[i]?.[0]?.key).slice(DAY_PREFIX.length) : null);
    return d ? dayPage(d, key(0), key(1), origin) : "none";
  }
  if (a !== undefined && top === "lists" && !isList(a)) return "none";
  if (a !== undefined && top === "sectors" && ![...sectorSlugs().keys()].some((s) => sectorSlug(s) === a)) return "none";
  const x = await read<ListsSnapshot>(db, LISTS_KEY);
  if (!x) return "later";
  if (top === "lists") return a !== undefined && isList(a) ? listPage(x, a, origin) : listsHub(x, origin);
  return a === undefined ? sectorsHub(x, origin) : (sectorPage(x, a, origin) ?? "later");
}

const KEEP = 600;
/** Null when the page doesn't exist: the caller answers "not found" with the app's own page. */
export async function handleSite(request: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  const path = url.pathname.replace(/(.)\/+$/, "$1");
  if (path !== url.pathname) return Response.redirect(url.origin + path, 301);
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(url.origin + path); // what a shared link adds doesn't make another copy
  const hit = await cache?.match(key);
  if (hit) return hit;
  let a: Answer;
  try {
    a = await renderSite(d1Db(env.DB), path, url.origin);
  } catch (e) {
    console.error("site page failed", path, e instanceof Error ? e.message : e);
    a = "later";
  }
  if (a === "none") return null;
  if (typeof a === "object") return Response.redirect(url.origin + a.to, 301);
  if (a === "later") return new Response(LATER, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "3600" } });
  const res = new Response(a, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": `public, max-age=${KEEP}` } });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
const LATER = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Back soon · Tudumm</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0b0d;color:#eeeae0;font:16px/1.5 system-ui,sans-serif;text-align:center"><div style="padding:24px"><h1 style="font-size:24px">This page isn't ready yet</h1><p>Please try again in a little while.</p><p><a href="/app" style="color:#f5b841">Open Tudumm</a></p></div></body></html>`;

/** Every page above that search engines should know, with the day it last changed. */
export async function siteMapEntries(db: MarketDb): Promise<[path: string, changed: string | null][]> {
  const out: [string, string | null][] = guidePaths().map((p) => [p, GUIDES_UPDATED]);
  const [x, l, days] = await Promise.all([read<IndexSnapshot>(db, INDEX_KEY), read<ListsSnapshot>(db, LISTS_KEY), dayList(db, 1000)]);
  if (l) for (const p of ["/lists", ...Object.keys(LISTS).map((k) => `/lists/${k}`), "/sectors", ...[...sectorSlugs().keys()].map((s) => `/sectors/${sectorSlug(s)}`)]) out.push([p, l.date]);
  if (days[0]) out.push(["/market", days[0]], ...days.map((d): [string, string] => [`/market/${d}`, d]));
  if (x) out.push(["/stocks", x.date], ...[...new Set(x.rows.map((r) => letterOf(r[1])))].map((c): [string, string] => [`/stocks/all/${c}`, x.date]), ...x.rows.map((r): [string, string] => [stockPath(r[0]), x.date]));
  return out;
}
