import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AllRow, MarketDay } from "../../runner/lib/scan.ts";

const { MemDb } = await import("../../runner/lib/memdb.ts");
const { buildPages } = await import("../../runner/lib/pages.ts");
const { upsertSnapshots } = await import("../src/market/store.ts");
const { DAY_PREFIX, INDEX_KEY, LISTS_KEY, sharesKey } = await import("../src/site/data.ts");
const { handleSite, isSitePath, renderSite, siteMapEntries } = await import("../src/site/index.ts");
const { GUIDES, guidePaths } = await import("../src/site/guides.ts");
const { isPrivatePage, pageOf, plainText, sitemap } = await import("../src/lib/preview.ts");
const { chargesOf } = await import("../../web/src/engine/charges.ts");
const O = "https://tudumm.in";

const { INSTRUMENTS } = await import("../src/market/instruments.ts");
const NAMES: [string, string][] = [...INSTRUMENTS.filter((i) => i.assetClass === "equity").map((i): [string, string] => [i.symbol, i.name]), ["M&M", "Mahindra & Mahindra"], ["BAJAJ-AUTO", "Bajaj Auto"], ["3MINDIA", "3M India"], ["EVIL", `<script>alert("x")</script>`], ["THIN", "Thinly Traded"]];
function market(n = 300): MarketDay[] {
  const close = NAMES.map(() => 100);
  return Array.from({ length: n }, (_, t) => ({
    date: new Date(Date.UTC(2026, 0, 1) + t * 86_400_000).toISOString().slice(0, 10),
    rows: NAMES.map(([s, name], k): AllRow => {
      const prev = close[k]!;
      const c = (close[k] = prev * (1 + Math.sin((t + 1) * (k + 1) * 1.3) * 0.012));
      return [s, prev, Math.max(prev, c) * 1.002, Math.min(prev, c) * 0.998, c, prev, 1e6, s === "THIN" ? 1e5 : 2e8, 900, name, `INE${k}`];
    }),
  }));
}
async function filled() {
  const db = new MemDb(["0002_market.sql"]);
  const p = buildPages(market(), new Map([["2026-10-27", [["NIFTY", 25078.65, -0.78]]]]));
  const rows = [...p.shards.map((s, n) => [sharesKey(n), s] as const), [INDEX_KEY, p.index] as const, [LISTS_KEY, p.lists] as const, ...p.days.map((d) => [DAY_PREFIX + d.date, d] as const)];
  await db.write(upsertSnapshots(rows.map(([key, json]) => ({ key, json, asOf: "2026-10-27T10:00:00.000Z", source: "nse-archives" })), "2026-10-27T14:00:00.000Z"));
  return db;
}
const db = await filled();
const get = async (path: string): Promise<string> => {
  const r = await renderSite(db, path, O);
  assert.ok(typeof r === "string" && r.length > 1000, `${path}: ${JSON.stringify(r).slice(0, 60)}`);
  return r;
};
const words = (html: string) => html.replace(/<(style|script)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").split(/\s+/).length;

test("every address in the sitemap opens, says something, and has its own title and description", async () => {
  const paths = (await siteMapEntries(db)).map(([p]) => p);
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(paths.includes("/stocks/M%26M") && paths.includes("/market/2026-10-27") && paths.includes("/sectors/banks") && !paths.includes("/stocks/THIN"));
  const seen = { title: new Set<string>(), about: new Set<string>() };
  for (const p of paths) {
    const html = await get(p);
    const title = /<title>(.*?)<\/title>/.exec(html)![1]!;
    const about = /name="description" content="(.*?)"/.exec(html)![1]!;
    assert.ok(!seen.title.has(title) && !seen.about.has(about), `${p} repeats another page's words`);
    seen.title.add(title), seen.about.add(about);
    assert.equal(html.match(/<h1[ >]/g)!.length, 1, p);
    assert.ok(html.includes(`<link rel="canonical" href="${O}${p.replace(/&/g, "&amp;")}">`) && html.includes('content="index,follow'), p);
    assert.ok(words(html) > 90, `${p}: ${words(html)} words`);
    assert.doesNotMatch(html, /undefined|NaN|Infinity|\[object|null%|₹-/, p);
    for (const [, j] of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) JSON.parse(j!);
  }
});

test("links inside the pages lead somewhere", async () => {
  const todo = ["/stocks"];
  const seen = new Set(todo);
  while (todo.length) {
    const html = await get(todo.pop()!);
    for (const [, h] of html.matchAll(/<a [^>]*href="(\/[^"]*)"/g)) {
      const path = h!.replace(/&amp;/g, "&");
      if (seen.has(path)) continue;
      seen.add(path);
      if (isSitePath(path)) todo.push(path);
      else assert.ok(pageOf(new URL(O + path)), `${path} is not a page`);
    }
  }
  for (const [p] of await siteMapEntries(db)) assert.ok(seen.has(p), `nothing links to ${p}`);
});

test("a share's page: names are made safe, thin shares stay out of search, one address each", async () => {
  assert.doesNotMatch(await get("/stocks/EVIL"), /<script>alert/);
  assert.match(await get("/stocks/THIN"), /content="noindex,follow"/);
  const r = await get("/stocks/RELIANCE");
  assert.match(r, /href="\/app\/i\/RELIANCE"/);
  assert.match(r, /27 October 2026/);
  assert.deepEqual(await renderSite(db, "/stocks/reliance", O), { to: "/stocks/RELIANCE" });
  assert.deepEqual(await renderSite(db, "/stocks/M&M", O), { to: "/stocks/M%26M" });
  for (const p of ["/stocks/NOPE", "/stocks/%E0%A4%A", "/stocks/RELIANCE/x", "/stocks/all/%3Cb%3E", "/lists/nope", "/lists/constructor", "/sectors/nope", "/sectors/telecom", "/market/2026-13-45", "/market/x", "/learn/nope", "/learn/rsi/x", "/hi/x", "/hi/learn/nope"]) assert.equal(await renderSite(db, p, O), "none", p);
});

test("before the first evening's data, pages ask search engines to come back", async () => {
  const empty = new MemDb(["0002_market.sql"]);
  for (const p of ["/stocks", "/stocks/RELIANCE", "/lists", "/lists/top-gainers", "/sectors/banks", "/market"]) assert.equal(await renderSite(empty, p, O), "later", p);
  assert.deepEqual((await siteMapEntries(empty)).map(([p]) => p), guidePaths());
  const env = { DB: { prepare: () => ({ bind: () => ({}) }), batch: async () => { throw new Error("down"); } } } as never;
  const res = (await handleSite(new Request(`${O}/stocks`), env, {} as never, new URL(`${O}/stocks`)))!;
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal((await handleSite(new Request(`${O}/stocks/`), env, {} as never, new URL(`${O}/stocks/`)))!.headers.get("location"), `${O}/stocks`);
  assert.equal((await handleSite(new Request(`${O}/stocks`, { method: "POST" }), env, {} as never, new URL(`${O}/stocks`)))!.status, 405);
});

test("guides: both languages match, and the sums in them are right", async () => {
  for (const g of GUIDES) {
    assert.ok(g.hi.parts.length >= 4 && /[\u0900-\u097F]/.test(g.hi.title), g.slug);
    assert.ok(g.en.description.length <= 170, `${g.slug}: ${g.en.description.length}`);
    const hi = await get(`/hi/learn/${g.slug}`);
    assert.match(hi, /<html lang="hi">/);
    assert.ok(hi.includes(`hreflang="en" href="${O}/learn/${g.slug}"`) && (await get(`/learn/${g.slug}`)).includes(`hreflang="hi" href="${O}/hi/learn/${g.slug}"`));
  }
  const c = chargesOf({ way: "delivery", qty: 100, buy: 500, sell: 510, brokerage: 0, depository: 15.34 });
  assert.deepEqual([Math.round(c.total), Math.round(c.net), Math.round(c.stt), c.stamp], [128, 872, 101, 7.5]);
  const d = chargesOf({ way: "intraday", qty: 100, buy: 500, sell: 500, brokerage: 20, depository: 0 }).total;
  assert.ok(Math.round(d) === 65 && Math.abs(d * 248 - 16_000) < 300);
});

test("addresses: private pages stay open, made-up ones are not found", () => {
  for (const p of ["/admin", "/admin/users", "/app/profile", "/app/account", "/app/receipt/abc", "/app/link", "/demo", "/analyst", "/app/proof"]) assert.ok(isPrivatePage(p), p);
  for (const p of ["/wp-login.php", "/app/nope", "/app/i/NOPE", "/adminx", "/app/receipt", "/stock"]) assert.ok(!isPrivatePage(p) && !pageOf(new URL(O + p)), p);
});

test("the app's own pages carry words and links before the app loads", () => {
  const home = plainText(pageOf(new URL(`${O}/`))!, null);
  assert.ok(words(home) > 120);
  for (const p of ["/stocks", "/lists", "/market", "/sectors", "/learn", "/hi/learn"]) assert.ok(home.includes(`href="${p}"`), p);
  const v = pageOf(new URL(`${O}/app/i/RELIANCE`))!;
  assert.match(plainText(v, v.symbol!), /href="\/stocks\/RELIANCE"/);
  assert.equal(pageOf(new URL(`${O}/app/i/NIFTY`))!.symbol, undefined);
  assert.ok(sitemap(O, [["/stocks/M%26M", "2026-10-27"]]));
});
