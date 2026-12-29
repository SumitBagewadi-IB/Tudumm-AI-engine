import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const { finder, parseHoldings, merge, summary } = await import("../src/engine/portfolio.ts");
const find = finder([["RELIANCE", "Reliance Industries Limited"], ["SBIN", "State Bank of India"], ["M&M", "Mahindra & Mahindra Limited"], ["BAJAJ-AUTO", "Bajaj Auto Limited"], ["INFY", "Infosys Limited"], ["DUPA", "Same Name Ltd"], ["DUPB", "Same Name Limited"]]);
const got = (t: string) => { const p = parseHoldings(t, find); return { items: p.items.map((i) => `${i.symbol}:${i.qty}@${Math.round(i.avg * 100) / 100}`).join(" "), unknown: p.unknown }; };

test("each broker's own file is read", () => {
  assert.equal(got('"Instrument","Qty.","Avg. cost","LTP","Cur. val"\n"SBIN","10","700.5","812","8120"\n"M&M","1,200","2,900.00","3000","1"').items, "SBIN:10@700.5 M&M:1200@2900");
  assert.equal(got("Holdings statement\nClient,XX\n\nStock Name,ISIN,Quantity,Average buy price,Closing price\nState Bank of India,INE1,5,600,800\nINFOSYS LTD,INE2,2,1500,1600\nTotal,,7,,").items, "SBIN:5@600 INFY:2@1500");
  assert.equal(got("Symbol;Net Qty;Avg Price\nNSE:SBIN-EQ;3;500\nBAJAJ-AUTO-EQ;1;9000").items, "SBIN:3@500 BAJAJ-AUTO:1@9000");
  assert.equal(got("\uFEFFName\tQuantity\tAvg Price\tLTP\r\nReliance Industries\t4\t2,450.10\t1221").items, "RELIANCE:4@2450.1");
});
test("pasted lines work, repeats are averaged, and what can't be matched is named", () => {
  const p = got("RELIANCE 10 1200\nReliance Industries, 10, 1400\nSBIN 5 @ 700\nNOSUCH 5 10\nSame Name 1 1\nhello");
  assert.equal(p.items, "RELIANCE:20@1300 SBIN:5@700");
  assert.deepEqual(p.unknown, ["NOSUCH", "Same Name", "hello"]);
});
test("sold-out, negative and broken rows are skipped", () => {
  assert.deepEqual(got("Symbol,Qty,Avg Price\nSBIN,0,700\nINFY,-5,1\nRELIANCE,abc,1\nM&M,1,=1+1"), { items: "", unknown: [] });
  assert.deepEqual(got(""), { items: "", unknown: [] });
});
test("the split is by value and leaves out what has no price", () => {
  const s = summary([{ symbol: "A", qty: 10, avg: 90, price: 100, changePct: 0, side: "bull" }, { symbol: "B", qty: 30, avg: 100, price: 100, changePct: 25, side: "bear" }, { symbol: "C", qty: 1, avg: 5, price: null, changePct: null, side: null }]);
  assert.equal(s.value, 4000);
  assert.equal(s.gain, 100);
  assert.equal(s.today, 600);
  assert.deepEqual(s.split, { bull: 25, neutral: 0, bear: 75, none: 0 });
  assert.deepEqual(s.biggest, { symbol: "B", pct: 75 });
  assert.equal(s.unpriced, 1);
  assert.equal(summary([]).biggest, null);
  assert.deepEqual(merge([[{ symbol: "A", qty: 1, avg: 10 }], [{ symbol: "A", qty: 3, avg: 20 }]]), [{ symbol: "A", qty: 4, avg: 17.5 }]);
});
