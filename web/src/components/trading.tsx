// Shared by the position-size calculator and the trade journal.
import { useId, useMemo, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { marketApi } from "../api/market";
import { useApi } from "../api/useApi";
import type { Kind } from "../engine/size";
import { instruments, useDataset } from "../engine/universe";

export const KINDS: [Kind, string][] = [["share", "Shares"], ["future", "Futures"], ["option", "Options"]];

/** Holdings, size and journal sit together, one tap apart on a phone too. */
export function TradeTabs() {
  return (
    <nav className="ttabs" aria-label="Your money">
      <NavLink to="/app/portfolio">Holdings</NavLink>
      <NavLink to="/app/practice">Practice</NavLink>
      <NavLink to="/app/size">Position size</NavLink>
      <NavLink to="/app/journal">Journal</NavLink>
      <NavLink to="/app/charges">Charges</NavLink>
      <NavLink to="/app/tax">Tax</NavLink>
    </nav>
  );
}

export function KindPicker({ kind, set }: { kind: Kind; set: (k: Kind) => void }) {
  return (
    <div className="tkinds" role="group" aria-label="What you're trading">
      {KINDS.map(([k, label]) => (
        <button key={k} type="button" aria-pressed={kind === k} onClick={() => set(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, bad, children }: { label: string; hint?: ReactNode; bad?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {bad ? <small className="c-short">{bad}</small> : hint ? <small className="t3">{hint}</small> : null}
    </label>
  );
}

/** A share, index or future by symbol or name. Anything can be typed; known names are suggested. */
export function SymbolInput({ value, set, invalid }: { value: string; set: (s: string) => void; invalid?: boolean }) {
  const id = useId();
  useDataset();
  const dir = useApi("market:shares", marketApi.shares, { staleMs: 3_600_000 }).data;
  const list = useMemo(() => {
    const m = new Map<string, string>(instruments.map((i) => [i.symbol, i.name]));
    for (const r of dir?.rows ?? []) if (!m.has(r[0])) m.set(r[0], r[1]);
    return [...m];
  }, [dir, instruments.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = value.trim().toUpperCase();
  const hits = useMemo(() => {
    if (!q) return [];
    const starts = list.filter(([s]) => s.startsWith(q));
    return [...starts, ...list.filter(([s, n]) => !s.startsWith(q) && n.toUpperCase().includes(q))].slice(0, 8);
  }, [list, q]);
  return (
    <>
      <input className="input mono" list={id} value={value} maxLength={24} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="RELIANCE" aria-invalid={invalid} onChange={(e) => set(e.target.value.toUpperCase())} />
      <datalist id={id}>
        {hits.map(([s, n]) => (
          <option key={s} value={s}>
            {n}
          </option>
        ))}
      </datalist>
    </>
  );
}

/** A link that opens one of the two pages with its boxes filled in. */
export function withValues(path: "/app/size" | "/app/journal" | "/app/practice", x: Record<string, string | number | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(x)) if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  return `${path}?${p}`;
}
/** A number from such a link, as text for a box. Anything else is dropped. */
export const numberFrom = (p: URLSearchParams, k: string) => (/^\d{1,9}(\.\d{1,6})?$/.test(p.get(k) ?? "") ? p.get(k)! : "");
export const symbolFrom = (p: URLSearchParams) => (/^[A-Z0-9][A-Z0-9&._:-]{0,23}$/.test(p.get("symbol") ?? "") ? p.get("symbol")! : "");
export const kindFrom = (p: URLSearchParams): Kind => KINDS.find(([k]) => k === p.get("kind"))?.[0] ?? "share";
