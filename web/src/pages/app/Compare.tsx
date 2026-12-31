// Up to four stocks or indices next to each other.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, X } from "lucide-react";
import { LiveUnavailable } from "../../components/badges";
import { useData } from "../../components/DataProvider";
import { usePageTitle } from "../../components/hooks";
import { MoodRing, MoodScale } from "../../components/Mood";
import { DirectionPill } from "../../components/signal";
import { arrow, fmtPrice, fmtSignedPct, upDown } from "../../engine/format";
import { useLiveStatus, useTick } from "../../engine/live";
import { mood, type Way } from "../../engine/mood";
import { isTrade, type Instrument } from "../../engine/types";
import { getInstrument, instruments, useDataset } from "../../engine/universe";

const MAX = 4;
const WAY: Record<Way, [string, string]> = { up: ["▲ Up", "c-long"], down: ["▼ Down", "c-short"], flat: ["No clear side", "t2"], none: ["No data", "t3"] };

export default function Compare() {
  usePageTitle("/app/compare");
  useDataset();
  const data = useData();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState("");
  const picked = [...new Set((params.get("s") ?? "").toUpperCase().split(","))].map((s) => getInstrument(s)).filter((i): i is Instrument => !!i).slice(0, MAX);
  const set = (list: string[]) => setParams(list.length ? { s: list.join(",") } : {}, { replace: true });
  const names = picked.map((i) => i.symbol);
  const left = instruments.filter((i) => !names.includes(i.symbol));
  // someone who picked a stock usually wants its rivals
  const rivals = picked[0] ? left.filter((i) => i.sector === picked[0]!.sector && i.assetClass === picked[0]!.assetClass).slice(0, 5) : [];
  if (data.phase !== "ready") return <LiveUnavailable />;
  return (
    <div className="cmp">
      <header className="tr__head">
        <h1 className="serif">Compare stocks</h1>
        <p className="t2">Put up to four next to each other and see where they differ.</p>
      </header>
      {picked.length < MAX && (
        <div className="cmp__add">
          <label className="field">
            <span>Add a stock or index</span>
            <select
              className="select"
              value={adding}
              onChange={(e) => {
                setAdding("");
                if (e.target.value) set([...names, e.target.value]);
              }}
            >
              <option value="">Choose…</option>
              {[...left].sort((a, b) => a.name.localeCompare(b.name)).map((i) => (
                <option key={i.symbol} value={i.symbol}>
                  {i.name} ({i.symbol})
                </option>
              ))}
            </select>
          </label>
          {rivals.length > 0 && (
            <div className="cmp__near">
              <span className="t3">Similar:</span>
              {rivals.map((i) => (
                <button key={i.symbol} type="button" className="fchip" onClick={() => set([...names, i.symbol])}>
                  <Plus size={12} aria-hidden="true" /> {i.symbol}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {picked.length > 0 && (
        <ul className="cmp__cols">
          {picked.map((i) => (
            <Column key={i.symbol} inst={i} remove={() => set(names.filter((n) => n !== i.symbol))} />
          ))}
        </ul>
      )}
      {picked.length > 0 && <p className="t3 tr__fine">A reading describes the data today. It isn't a forecast or advice.</p>}
    </div>
  );
}

function Column({ inst, remove }: { inst: Instrument; remove: () => void }) {
  const { price } = useTick(inst.symbol);
  const status = useLiveStatus(inst.symbol);
  const pct = (price / inst.prevClose - 1) * 100;
  const m = mood(inst.signal);
  const s = isTrade(inst.signal) && status !== "sit_out" ? inst.signal : null;
  return (
    <li className="panel cmp__col">
      <button type="button" className="btn btn--ghost btn--icon btn--sm cmp__x" aria-label={`Remove ${inst.symbol}`} onClick={remove}>
        <X size={14} />
      </button>
      <MoodRing m={m} size={64} />
      <div className="cmp__id">
        <Link to={`/app/i/${inst.symbol}`} className="mono">
          {inst.symbol}
        </Link>
        <span className="t3">{inst.name}</span>
      </div>
      <b className={`mcard__side is-${m.side ?? "none"}`}>{m.label}</b>
      <dl>
        <div>
          <dt>Price</dt>
          <dd className="mono">{fmtPrice(inst, price)}</dd>
        </div>
        <div>
          <dt>Today</dt>
          <dd className={`mono ${upDown(pct)}`}>
            {arrow(pct)} {fmtSignedPct(pct)}
          </dd>
        </div>
        {m.checks.map((c) => (
          <div key={c.id}>
            <dt>{c.name}</dt>
            <dd className={WAY[c.way][1]}>{WAY[c.way][0]}</dd>
          </div>
        ))}
        <div>
          <dt>Open consideration</dt>
          <dd>{s ? <DirectionPill direction={s.direction} size="sm" /> : <span className="t3">None</span>}</dd>
        </div>
        <div>
          <dt>Sector</dt>
          <dd>{inst.sector ?? "–"}</dd>
        </div>
      </dl>
      <MoodScale m={m} />
      <p className="t2 cmp__why">{m.why}</p>
    </li>
  );
}
