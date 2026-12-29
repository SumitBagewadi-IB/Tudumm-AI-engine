// Research desk: notes on open calls (trade room) and long-term ideas (invest room).
import { useState, type FormEvent, type ReactNode } from "react";
import { api } from "../admin/api";
import { ago, dateOnly, dateTime } from "../admin/format";
import { useApi, useMutation, useNow } from "../admin/hooks";
import { Async, ConfirmDialog, Empty, ErrorNote, Pill, Section, type Tone } from "../admin/ui";
import type { AnalystMe, DeskItem } from "./form";

type Stance = "buy" | "hold" | "reduce";
const STANCES: [Stance, string][] = [["buy", "Buy"], ["hold", "Hold"], ["reduce", "Reduce"]];
const TONE: Record<Stance, Tone> = { buy: "ok", hold: "neutral", reduce: "bad" };
interface Update {
  id: string;
  by: string;
  stance: Stance | null;
  body: string;
  at: string;
}
interface OpenCall {
  id: string;
  symbol: string;
  direction: string;
  status: string;
  by: string;
  canPost: boolean;
  issuedAt: string;
  updates: Update[];
}
interface DeskIdea {
  id: string;
  symbol: string;
  title: string;
  status: "active" | "closed";
  stance: Stance;
  price: number;
  publishedAt: string;
  reviewBy: string;
  closePrice: number | null;
  hidden: boolean;
  updates: Update[];
}
interface RoomsData {
  calls: OpenCall[];
  ideas: DeskIdea[];
}

export const useRooms = () => useApi<RoomsData>("/api/analyst/rooms");
type Q = ReturnType<typeof useRooms>;

const inMonths = (m: number) => {
  const d = new Date();
  d.setMonth(d.getMonth() + m);
  return d.toISOString().slice(0, 10);
};

function Posts({ items }: { items: Update[] }) {
  const now = useNow(60_000);
  if (!items.length) return null;
  return (
    <ul className="an-posts">
      {items.map((u) => (
        <li key={u.id}>
          <span className="t3" title={dateTime(u.at)}>
            {u.by}, {ago(u.at, now)}
          </span>{" "}
          {u.stance && <Pill tone={TONE[u.stance]}>{u.stance}</Pill>}
          <p>{u.body}</p>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- trade room ---------------- */

export function CallNotes({ q }: { q: Q }) {
  return (
    <Section title="Notes on open calls" meta="followers with Intermediate or Pro are notified">
      <p className="t3 an-help">Say what changed and what you're watching. A note never moves the recorded stop, targets or result, and it can't be edited once posted.</p>
      <Async q={q} label="Loading open calls">
        {(d) => (d.calls.length ? <div className="an-stack">{d.calls.map((c) => <CallNote key={c.id} c={c} onPosted={q.reload} />)}</div> : <Empty title="No calls are open." />)}
      </Async>
    </Section>
  );
}

function CallNote({ c, onPosted }: { c: OpenCall; onPosted: () => void }) {
  const [text, setText] = useState("");
  const post = useMutation(async () => api(`/api/analyst/rooms/calls/${encodeURIComponent(c.id)}/updates`, { method: "POST", body: { body: text } }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await post.run()) {
      setText("");
      onPosted();
    }
  };
  return (
    <form className="an-item" onSubmit={submit}>
      <div className="an-row">
        <b className="mono">
          {c.symbol} <span className={c.direction === "LONG" ? "c-long" : "c-short"}>{c.direction}</span>
        </b>
        <span className="t3">{c.by === "engine" ? "from the engine" : `by ${c.by}`}</span>
      </div>
      <Posts items={c.updates} />
      {c.canPost ? (
        <>
          <textarea className="input adm-textarea" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Results are due Thursday; expect a wider range until then" aria-label={`Note on ${c.symbol}`} />
          {post.error ? <ErrorNote error={post.error} compact /> : null}
          <div className="an-act__b">
            <button type="submit" className="btn btn--sm" disabled={post.pending || text.trim().length < 5}>
              {post.pending ? "Posting…" : "Post note"}
            </button>
          </div>
        </>
      ) : (
        <p className="t3">Only {c.by} can post on this call.</p>
      )}
    </form>
  );
}

/* ---------------- invest room ---------------- */

const NOT_INVESTABLE = new Set(["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"]);
const blank = { symbol: "", stance: "buy" as Stance, title: "", thesis: "", risks: "", invalidation: "", horizonMonths: "24", reviewBy: inMonths(3), holdsPosition: null as boolean | null, disclosure: "" };
type IdeaForm = typeof blank;

function ideaProblems(f: IdeaForm, me: AnalystMe, item: DeskItem | undefined): string[] {
  const out: string[] = [];
  const len = (s: string) => s.trim().length;
  if (me.approvalRequired) out.push("The owner is reviewing all research first, so ideas can't be published right now.");
  if (!f.symbol) out.push("Choose an instrument.");
  else if (!item || item.price === null) out.push(`There's no price for ${f.symbol} yet.`);
  if (item?.paused) out.push(`Research is paused for ${item.symbol}.`);
  if (len(f.title) < 8) out.push("Write a headline (at least 8 characters).");
  if (len(f.thesis) < 100) out.push("Write the reasoning (at least 100 characters).");
  if (len(f.risks) < 40) out.push("Describe the risks (at least 40 characters).");
  if (len(f.invalidation) < 10) out.push("Say what would change your view.");
  const h = Number(f.horizonMonths);
  if (!Number.isInteger(h) || h < 6 || h > 120) out.push("The holding period must be 6 to 120 months.");
  if (!f.reviewBy || f.reviewBy <= new Date().toISOString().slice(0, 10)) out.push("Choose a review date after today.");
  if (f.holdsPosition === null) out.push("State whether you hold this investment.");
  else if (f.holdsPosition && len(f.disclosure) < 5) out.push("Describe what you hold.");
  return out;
}

export function Ideas({ q, me, items }: { q: Q; me: AnalystMe; items: DeskItem[] }) {
  const [f, setF] = useState<IdeaForm>(blank);
  const [confirm, setConfirm] = useState(false);
  const set = <K extends keyof IdeaForm>(k: K, v: IdeaForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const item = items.find((i) => i.symbol === f.symbol);
  const todo = ideaProblems(f, me, item);
  const publish = useMutation(async () => api("/api/analyst/rooms/ideas", { method: "POST", body: { ...f, horizonMonths: Number(f.horizonMonths) } }));
  return (
    <div className="an-comp">
      <Section title="New long-term idea" meta="shown to users on the Pro plan">
        <div className="an-stack">
          <div className="an-levels">
            <Field label="Instrument">
              <select className="select" value={f.symbol} onChange={(e) => set("symbol", e.target.value)}>
                <option value="">Choose…</option>
                {items
                  .filter((i) => !NOT_INVESTABLE.has(i.symbol))
                  .map((i) => (
                    <option key={i.symbol} value={i.symbol}>
                      {i.symbol} · {i.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Your view">
              <StanceSelect value={f.stance} onChange={(s) => set("stance", s)} />
            </Field>
            <Field label="Hold for at least" hint="months">
              <input className="input mono" type="number" min={6} max={120} value={f.horizonMonths} onChange={(e) => set("horizonMonths", e.target.value)} />
            </Field>
            <Field label="Review by">
              <input className="input mono" type="date" value={f.reviewBy} onChange={(e) => set("reviewBy", e.target.value)} />
            </Field>
          </div>
          {item && item.price !== null && (
            <p className="t3">
              Results are measured from the last price: <b className="mono">{item.price}</b> {item.currency}
              {item.asOf ? `, from ${dateTime(item.asOf)}` : ""}.
            </p>
          )}
          <Field label="Headline" hint="visible to everyone, so leave out your view">
            <input className="input" maxLength={120} value={f.title} onChange={(e) => set("title", e.target.value)} />
          </Field>
          <Field label="Reasoning" hint={`${f.thesis.trim().length}/6000`}>
            <textarea className="input adm-textarea" rows={8} maxLength={6000} value={f.thesis} onChange={(e) => set("thesis", e.target.value)} placeholder="The business, its growth and valuation, and why the market may be wrong" />
          </Field>
          <Field label="Risks">
            <textarea className="input adm-textarea" rows={4} maxLength={3000} value={f.risks} onChange={(e) => set("risks", e.target.value)} />
          </Field>
          <Field label="What would change your view">
            <input className="input" maxLength={600} value={f.invalidation} onChange={(e) => set("invalidation", e.target.value)} placeholder="e.g. Two quarters of falling margins" />
          </Field>
          <fieldset className="an-hold">
            <legend>Do you hold this investment?</legend>
            {([[false, "No"], [true, "Yes"]] as const).map(([v, label]) => (
              <label key={label} className="an-check">
                <input type="radio" name="idea-holds" checked={f.holdsPosition === v} onChange={() => set("holdsPosition", v)} /> {label}
              </label>
            ))}
          </fieldset>
          <Field label="Disclosure" hint={f.holdsPosition ? "required, shown to users" : "optional, shown to users"}>
            <input className="input" maxLength={400} value={f.disclosure} onChange={(e) => set("disclosure", e.target.value)} />
          </Field>
          {todo.length > 0 && (
            <div className="an-todo">
              <b>Before you can publish</b>
              <ul>
                {todo.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="an-act__b">
            <button type="button" className="btn btn--primary" disabled={todo.length > 0} onClick={() => (publish.reset(), setConfirm(true))}>
              Publish idea
            </button>
          </div>
        </div>
      </Section>
      <Section title="My ideas">
        <Async q={q} label="Loading your ideas">
          {(d) => (d.ideas.length ? <div className="an-stack">{d.ideas.map((i) => <MyIdea key={i.id} i={i} onChange={q.reload} />)}</div> : <Empty title="You haven't published an idea yet." />)}
        </Async>
      </Section>
      <ConfirmDialog
        open={confirm}
        title={`Publish your ${f.symbol} idea?`}
        confirmLabel="Publish to users"
        onConfirm={async () => {
          if (await publish.run()) {
            setConfirm(false);
            setF(blank);
            q.reload();
          }
        }}
        onClose={() => setConfirm(false)}
        pending={publish.pending}
        error={publish.error}
      >
        <p>
          It appears under your name{me.regNo ? ` (${me.regNo})` : ""}. You can't edit it afterwards, only add updates or close it, and its result stays public.
        </p>
      </ConfirmDialog>
    </div>
  );
}

function MyIdea({ i, onChange }: { i: DeskIdea; onChange: () => void }) {
  const [mode, setMode] = useState<"update" | "close" | null>(null);
  const [text, setText] = useState("");
  const [stance, setStance] = useState<Stance>(i.stance);
  const [reviewBy, setReviewBy] = useState(inMonths(3));
  const act = useMutation(async () =>
    mode === "close"
      ? api(`/api/analyst/rooms/ideas/${i.id}/close`, { method: "POST", body: { reason: text } })
      : api(`/api/analyst/rooms/ideas/${i.id}/updates`, { method: "POST", body: { stance, body: text, reviewBy } }),
  );
  const start = (m: "update" | "close") => {
    act.reset();
    setText("");
    setStance(i.stance);
    setMode(m);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await act.run()) {
      setMode(null);
      onChange();
    }
  };
  const overdue = i.status === "active" && i.reviewBy < new Date().toISOString().slice(0, 10);
  return (
    <div className="an-item">
      <div className="an-row">
        <span>
          <b className="mono">{i.symbol}</b> {i.title}
        </span>
        <span className="adm-inline">
          <Pill tone={TONE[i.stance]}>{i.stance}</Pill>
          {i.hidden ? <Pill tone="warn">hidden by the owner</Pill> : i.status === "closed" ? <Pill>closed</Pill> : overdue ? <Pill tone="warn">review overdue</Pill> : null}
        </span>
      </div>
      <p className="t3">
        Published {dateOnly(i.publishedAt)} at <span className="mono">{i.price}</span>
        {i.status === "closed" ? (
          <>
            , closed at <span className="mono">{i.closePrice}</span>
          </>
        ) : (
          `, review by ${dateOnly(i.reviewBy)}`
        )}
      </p>
      <Posts items={i.updates} />
      {i.status === "active" && !i.hidden && mode === null && (
        <div className="an-act__b">
          <button type="button" className="btn btn--sm" onClick={() => start("update")}>
            Post update
          </button>
          <button type="button" className="btn btn--sm adm-btn-danger" onClick={() => start("close")}>
            Close idea
          </button>
        </div>
      )}
      {mode && (
        <form className="an-stack" onSubmit={submit}>
          {mode === "update" && (
            <div className="an-levels">
              <Field label="Your view now">
                <StanceSelect value={stance} onChange={setStance} />
              </Field>
              <Field label="Next review by">
                <input className="input mono" type="date" value={reviewBy} onChange={(e) => setReviewBy(e.target.value)} required />
              </Field>
            </div>
          )}
          <Field label={mode === "close" ? "Why are you closing it?" : "What changed?"} hint={mode === "close" ? "the result is recorded at the last price; this can't be undone" : "at least 20 characters"}>
            <textarea className="input adm-textarea" rows={3} maxLength={mode === "close" ? 1000 : 3000} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          {act.error ? <ErrorNote error={act.error} compact /> : null}
          <div className="an-act__b">
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setMode(null)}>
              Cancel
            </button>
            <button type="submit" className={`btn btn--sm ${mode === "close" ? "adm-btn-danger" : "btn--primary"}`} disabled={act.pending || text.trim().length < (mode === "close" ? 10 : 20)}>
              {act.pending ? "Saving…" : mode === "close" ? "Close for good" : "Publish update"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function StanceSelect({ value, onChange }: { value: Stance; onChange: (s: Stance) => void }) {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value as Stance)}>
      {STANCES.map(([k, l]) => (
        <option key={k} value={k}>
          {l}
        </option>
      ))}
    </select>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>
        {label}
        {hint && <span className="t3"> · {hint}</span>}
      </span>
      {children}
    </label>
  );
}
