// Which stocks changed mood since this device last opened Tudumm.
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, X } from "lucide-react";
import { marketApi } from "../api/market";
import { useApi } from "../api/useApi";
import { fmtDate } from "../engine/format";
import { storage, useStore, watchlistStore } from "../engine/profile";
import { look, readSeen, sinceThen } from "../engine/seen";
import { MoodIcon } from "./Mood";
import { SIDE_WORD } from "./MoodStory";

const KEY = "tudumm.seen.v1";
const FEW = 6;
export function SinceThen() {
  const watched = useStore(watchlistStore);
  const [seen, setSeen] = useState(() => {
    const s = look(readSeen(storage.get(KEY)), Date.now());
    storage.set(KEY, JSON.stringify(s));
    return s;
  });
  const [all, setAll] = useState(false);
  const r = useApi("moods:changes", marketApi.moodChanges, { staleMs: 600_000 });
  const list = sinceThen(r.data?.changes ?? [], seen.base, watched);
  if (!list.length) return null;
  const close = () => {
    // everything on the list counts as seen, today's included
    const newest = list.reduce((d, x) => (x.day > d ? x.day : d), seen.upTo);
    const s = { ...seen, base: newest, upTo: newest };
    storage.set(KEY, JSON.stringify(s));
    setSeen(s);
  };
  const shown = all ? list : list.slice(0, FEW);
  return (
    <section className="panel since" aria-label="What changed since you last looked">
      <header>
        <h2>
          {list.length === 1 ? "One stock" : `${list.length} stocks`} changed mood since you last looked
        </h2>
        <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Close this list" onClick={close}>
          <X size={15} />
        </button>
      </header>
      <ul>
        {shown.map((x) => (
          <li key={x.symbol}>
            <Link to={`/app/i/${encodeURIComponent(x.symbol)}`} title={`Changed on ${fmtDate(x.day)}`}>
              <b className="mono">{x.symbol}</b>
              {x.mine && <span className="since__mine">watching</span>}
              <span className="since__move">
                <MoodIcon side={x.from} size={16} />
                <span className="sr-only">{SIDE_WORD[x.from]} to</span>
                <ArrowRight size={12} aria-hidden="true" />
                <MoodIcon side={x.to} size={16} /> {SIDE_WORD[x.to]}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {list.length > FEW && (
        <button type="button" className="u-link since__more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
    </section>
  );
}
