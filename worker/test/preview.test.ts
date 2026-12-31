import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const { MemDb } = await import("../../runner/lib/memdb.ts");
const { isPreviewBot, pageOf, previewFor, robots, sitemap, sitemapPaths } = await import("../src/lib/preview.ts");
const { stmt, upsertQuotes } = await import("../src/market/store.ts");
const at = (path: string) => new URL(`https://tudumm.in${path}`);

test("a shared link previews the price, and never a call that is held", async () => {
  const db = new MemDb(["0002_market.sql", "0004_lifecycle_forming.sql", "0005_analyst.sql", "0009_more_instruments.sql"]);
  const iso = "2026-12-28T10:00:00.000Z";
  await db.write(upsertQuotes([{ symbol: "RELIANCE", price: 1230.4, prevClose: null, changePct: null, asOf: iso, source: "5paisa" }], iso));
  const v = await previewFor(db, at("/app/i/RELIANCE?shared=2026-12-28"));
  assert.equal(v!.title, "RELIANCE (Reliance Industries): price, trend and checks · Tudumm");
  assert.match(v!.description, /₹1,230\.40 on 28 Dec\. .*Not investment advice\.$/);
  const cols = (await db.read([stmt("SELECT name, type, \"notnull\" AS req, dflt_value AS d FROM pragma_table_info('live_signals')")]))[0]!;
  const val: Record<string, unknown> = { symbol: "RELIANCE", market: "IN", status: "pending", direction: "SHORT", entry_low: 1266.82, entry_high: 1278.71, stop: 1308.42, held: 1, published: 0, style: "Swing", source: "5paisa", freshness: "realtime" };
  const use = cols.filter((c) => c.name in val || (c.req && c.d === null) || c.name === "id");
  await db.write([stmt(`INSERT INTO live_signals (${use.map((c) => c.name).join(", ")}) VALUES (${use.map(() => "?").join(", ")})`, ...use.map((c) => (val[String(c.name)] ?? (c.type === "TEXT" ? "x" : 1)) as string | number))]);
  assert.doesNotMatch((await previewFor(db, at("/app/i/RELIANCE")))!.description, /Entry/);
  await db.write([stmt("UPDATE live_signals SET held = 0, published = 1")]);
  const open = await previewFor(db, at("/app/i/RELIANCE"));
  assert.match(open!.title, /Drop \(sell\) consideration open/);
  assert.match(open!.description, /Entry 1,266\.82 to 1,278\.71, Safe \(stop-loss\) 1,308\.42/);
});

test("unknown pages and odd input are left alone", async () => {
  const db = new MemDb(["0002_market.sql"]);
  for (const p of ["/app/i/NOPE", "/app/i/%E0%A4%A", "/app/account", "/app/i/RELIANCE/x"]) assert.equal(await previewFor(db, at(p)), null, p);
  assert.doesNotMatch((await previewFor(db, at('/app/opportunities?stock="><script>')))!.title, /script/);
  assert.ok(isPreviewBot("WhatsApp/2.23.20.0"));
  assert.ok(!isPreviewBot("Mozilla/5.0 (iPhone) Safari/604.1"));
});

test("every public page has its own words, and private pages have none", async () => {
  const seen = new Set<string>();
  for (const p of sitemapPaths()) {
    const v = pageOf(at(p));
    assert.ok(v, p);
    assert.equal(v.canonical, p);
    if (!["/app/support", "/terms", "/privacy", "/risk"].includes(p)) assert.ok(v.description.length >= 60 && v.description.length <= 200, `${p}: ${v.description.length}`);
    assert.ok(!seen.has(v.title), `${p} repeats a title`);
    seen.add(v.title);
  }
  for (const p of ["/admin", "/admin/users", "/analyst", "/app/account", "/app/profile", "/app/link", "/nope"]) assert.equal(pageOf(at(p)), null, p);
  assert.equal(pageOf(at("/app/segments?segment=evil"))!.canonical, "/app/segments");
  assert.equal(pageOf(at("/app/?shared=1"))!.canonical, "/app");
  const xml = await sitemap("https://tudumm.in").text();
  assert.equal(xml.match(/<loc>/g)!.length, sitemapPaths().length);
  assert.ok(!xml.includes("/admin"));
  assert.match(await robots("https://tudumm.in").text(), /Sitemap: https:\/\/tudumm\.in\/sitemap\.xml/);
});

test("every page and instrument has its picture (scripts/make-previews.mjs)", async () => {
  const { existsSync } = await import("node:fs");
  const { PAGES } = await import("../src/lib/pages.ts");
  const { INSTRUMENTS } = await import("../src/market/instruments.ts");
  const names = [...Object.values(PAGES).map((p) => p.image), ...INSTRUMENTS.map((i) => `i/${i.symbol}`)];
  assert.deepEqual(names.filter((n) => !existsSync(new URL(`../../web/public/og/${n}.png`, import.meta.url))), []);
});
