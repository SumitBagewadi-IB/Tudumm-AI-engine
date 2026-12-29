import { test } from "node:test";
import assert from "node:assert/strict";
import { shareText, shareUrl, sharedDay, sinceShared, whatsappUrl, type ShareItem } from "../src/engine/share.ts";

const NOW = Date.parse("2026-12-28T20:00:00Z"); // 01:30 on the 29th in India
const item: ShareItem = { symbol: "RELIANCE", name: "Reliance *Industries*", headline: "Short call", tone: "down", price: "₹1,230.40", changePct: 0.13, when: "28 Dec 15:30", rows: [["Entry", "1,266 to 1,278"]], by: null, path: "/app/i/RELIANCE", from: "signals" };

test("the message has the facts, a dated link and no stray formatting", () => {
  const url = shareUrl("https://tudumm.in", item.path, NOW);
  assert.equal(url, "https://tudumm.in/app/i/RELIANCE?shared=2026-12-29");
  assert.equal(shareUrl("https://t", "/app/segments?segment=commodity", NOW), "https://t/app/segments?segment=commodity&shared=2026-12-29");
  const text = shareText(item, url);
  assert.ok(text.startsWith("*RELIANCE* · Short call\nReliance Industries\n₹1,230.40 (+0.13%), 28 Dec 15:30\n\nEntry: 1,266 to 1,278\n\n"));
  assert.ok(text.includes(url) && text.includes("not investment advice"));
  assert.doesNotMatch(text, /null|undefined/);
  assert.equal(decodeURIComponent(whatsappUrl(text).split("text=")[1]!), text);
});

test("only a real, past day counts as shared", () => {
  assert.equal(sharedDay("?shared=2026-12-28", NOW), "2026-12-28");
  for (const bad of ["", "?shared=2027-01-01", "?shared=yesterday", "?shared=2026-13-45", "?shared=<b>"]) assert.equal(sharedDay(bad, NOW), null, bad);
});

test("the move since sharing starts at that day's close, or the last one before a holiday", () => {
  const bars = ["2026-12-24", "2026-12-28"].map((d, i) => ({ t: Date.parse(`${d}T00:00:00Z`) / 1000, c: i ? 110 : 100 }));
  assert.deepEqual(sinceShared(bars, "2026-12-26", 105), { from: 100, pct: (105 / 100 - 1) * 100, date: "2026-12-24" });
  assert.equal(sinceShared(bars, "2026-12-28", 110)!.pct, 0);
  assert.equal(sinceShared(bars, "2026-12-01", 110), null);
});
