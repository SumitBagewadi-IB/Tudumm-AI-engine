// Tonight's scan for analysts: pick a stock, and the call form opens with the facts and levels filled in.
import { UPDATING } from "../engine/format";
import { useState } from "react";
import { signed } from "../admin/format";
import type { Query } from "../admin/hooks";
import { Async, Empty, Pill, Section } from "../admin/ui";
import type { OppRow } from "../api/opps";
import type { DeskItem } from "./form";

export type ShortRow = OppRow & { covered: boolean };
export type ShortRes = { available: false } | { available: true; date: string; foDate: string | null; hold: number; rows: ShortRow[]; record: { winPct: number; avgPct: number; marketPct: number; sessions: number } | null };

/** Facts and levels only. Scores and the thesis stay with the analyst. */
export function prefill(r: ShortRow, hold: number, item: DeskItem | undefined): Record<string, unknown> {
  const price = item?.price ?? r.price ?? NaN; // unknown: the levels stay empty for the analyst to fill
  const risk = price - r.stop;
  const at = (x: number) => (!Number.isFinite(x) ? "" : (Math.round(x * 100) / 100).toString());
  const half = (r.atrPct / 100) * price * 0.25;
  const note = (n: string) => ({ score: 0, note: n });
  return {
    direction: "LONG",
    entryLow: at(price - half),
    entryHigh: at(price + half),
    stop: at(r.stop),
    target1: at(price + risk * 1.5),
    target2: at(price + risk * 2.5),
    expiryBars: hold,
    layers: {
      price: note(`Above a rising 50-day average, up ${r.momentumPct}% over six months, ${r.offHighPct}% below its 52-week high.`),
      flow: note(`${r.upVolPct}% of 50-day volume traded on rising days. About ₹${r.valueCr} crore changes hands a day.`),
      derivatives: r.fut ? note(`Futures: ${r.fut.buildUp.toLowerCase()}, open positions ${signed(r.fut.oiChangePct, 1, "%")}${r.fut.pcr !== null ? `, put-call ratio ${r.fut.pcr}` : ""}.`) : { score: null, note: "No futures or options on this stock." },
      fundamentals: { score: 0, note: "" },
      context: { score: 0, note: "" },
    },
  };
}

export function Shortlist({ q, items, onUse }: { q: Query<ShortRes>; items: DeskItem[]; onUse: (r: ShortRow, hold: number) => void }) {
  const [only, setOnly] = useState(true);
  return (
    <Async q={q} label="Loading the scan">
      {(d) => {
        if (!d.available) return <div className="adm-card"><Empty title="The first scan hasn't run yet." /></div>;
        const open = new Set(items.filter((i) => i.openCall).map((i) => i.symbol));
        const rows = d.rows.filter((r) => !only || r.covered);
        return (
          <Section
            title="Stocks that passed the scan"
            meta={`${d.date}${d.record ? ` · average ${signed(d.record.avgPct, 2, "%")} over ${d.hold} sessions, average stock ${signed(d.record.marketPct, 2, "%")}` : ""}`}
            actions={
              <label className="an-check">
                <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Only stocks a consideration can be published on ({d.rows.filter((r) => r.covered).length} of {d.rows.length})
              </label>
            }
            flush
          >
            {rows.length === 0 ? (
              <Empty title="None of today's stocks can carry a consideration yet.">Untick the box to see the whole list.</Empty>
            ) : (
              <div className="scroll-x">
                <table className="dtable adm-table">
                  <thead>
                    <tr>
                      <th>Stock</th>
                      <th className="r">Price</th>
                      <th className="r">Six months</th>
                      <th className="r">Below high</th>
                      <th className="r">Daily swing</th>
                      <th>Futures</th>
                      <th className="r">Days listed</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.symbol}>
                        <td>
                          <span className="adm-sig">
                            <b className="mono">{r.symbol}</b>
                            <span className="t3">{r.name}</span>
                          </span>
                        </td>
                        <td className="r mono">{r.price?.toLocaleString("en-IN") ?? UPDATING}</td>
                        <td className="r mono">{signed(r.momentumPct, 0, "%")}</td>
                        <td className="r mono">{r.offHighPct}%</td>
                        <td className="r mono">{r.atrPct}%</td>
                        <td>{r.fut?.buildUp ?? "—"}</td>
                        <td className="r mono">{r.days === 1 ? "new" : r.days}</td>
                        <td className="r">
                          {!r.covered ? (
                            <Pill tone="neutral">research only</Pill>
                          ) : open.has(r.symbol) ? (
                            <Pill tone="info">consideration open</Pill>
                          ) : (
                            <button type="button" className="btn btn--sm" onClick={() => onUse(r, d.hold)}>
                              Start a consideration
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        );
      }}
    </Async>
  );
}
