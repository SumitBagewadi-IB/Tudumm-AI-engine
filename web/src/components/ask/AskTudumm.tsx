// Tudumm on the page: the button in the corner and the window you talk in.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowUp, Ear, Mic, PhoneOff, ThumbsDown, ThumbsUp, Volume2, VolumeX, X } from "lucide-react";
import { api, errorText } from "../../api/client";
import { track } from "../../api/events";
import { useSession } from "../../api/session";
import { mood } from "../../engine/mood";
import { storage } from "../../engine/profile";
import { isTrade } from "../../engine/types";
import { getInstrument, useDataset } from "../../engine/universe";
import { useStatuses } from "../../engine/live";
import { MoodRing } from "../Mood";
import { useMedia, useReducedMotion } from "../hooks";
import { LevelsRow, LivePrice } from "../signal";
import { toast } from "../ui";
import { canListen, canSpeak, hush, listen, say, SILENCE, useTalk, warm } from "./talk";
import { Face, Stage } from "./Stage";
import { canWake, holdWake, setWake, useWake, watchWake } from "./wake";
import type { Mood } from "./look";
import "../../styles/ask.css";

interface Answer { answer: string; by: "ai" | "tudumm"; symbols: string[]; links: [string, string][]; next: string[]; topics: string[] }
interface Msg { id: number; q: string; a?: Answer; failed?: string; rated?: boolean }

const MET = "tudumm.tudu.met.v1", SOUND = "tudumm.tudu.sound.v1", LANG = "tudumm.tudu.lang.v1";
const MAX = 300;
/** Kept while the page stays open, so moving between pages doesn't lose the conversation. */
let kept: Msg[] = [];
let ids = 0;

/** What Tudumm says when the window opens, once per visit. */
let greeted = false;
function greeting(hindi: boolean, name: string | undefined, symbol: string | null): string {
  const h = new Date().getHours();
  if (hindi) return `नमस्ते${name ? ` ${name}` : ""}! मैं टुडुम हूँ, बाज़ार वाला आपका दोस्त। ${symbol ? `${symbol} के बारे में पूछिए` : "किसी भी शेयर के बारे में पूछिए"}, या बोलकर बात कीजिए।`;
  return `${h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"}${name ? `, ${name}` : ""}! I'm Tudumm, your market friend. ${symbol ? `Want to know what's behind ${symbol}'s reading?` : "Ask me about any stock or today's market."}`;
}

const pageSymbol = (path: string) => /^\/app\/i\/([^/]+)/.exec(path)?.[1];

export default function AskTudumm() {
  const [open, setOpen] = useState(false);
  const [hello, setHello] = useState(false);
  /** Opened by voice: start listening at once. */
  const [woken, setWoken] = useState(false);
  const wake = useWake();
  const { pathname } = useLocation();
  const button = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (storage.get(MET)) return;
    const t = window.setTimeout(() => !storage.get(MET) && setHello(true), 1_500);
    return () => window.clearTimeout(t);
  }, []);
  useEffect(
    () =>
      watchWake(() => {
        storage.set(MET, "1");
        setHello(false);
        opened.current = true;
        track("ask_wake");
        setWoken(true);
        setOpen(true);
      }),
    [],
  );
  useEffect(() => holdWake(open), [open]);
  const met = () => {
    storage.set(MET, "1");
    setHello(false);
  };
  useEffect(() => {
    if (!open && opened.current) button.current?.focus();
  }, [open]);
  if (open) return <Window path={pathname} woken={woken} close={() => (setOpen(false), setWoken(false))} />;
  return (
    <div className="askbtn">
      {hello && (
        <p className="askbtn__hi" role="status">
          <span>Hi, I'm Tudumm. Ask me anything about the market.</span>
          <button type="button" aria-label="Close this message" onClick={met}>
            <X size={14} />
          </button>
        </p>
      )}
      {wake === "tap" && (
        <button type="button" className="askbtn__wake" onClick={() => void turnWake(true)}>
          <Ear size={14} aria-hidden="true" /> Tap so I can hear “Hey Tudumm”
        </button>
      )}
      <button
        ref={button}
        type="button"
        className={`askbtn__b ${wake === "on" ? "is-hearing" : ""}`}
        aria-label="Ask Tudumm"
        title={wake === "on" ? "Say “Hey Tudumm”, or tap" : "Ask Tudumm"}
        onClick={() => {
          met();
          opened.current = true;
          warm(true);
          track("ask_open", { page: pageSymbol(pathname) ? "stock" : pathname.split("/")[2] || "home" });
          setOpen(true);
        }}
      >
        <Face size={64} />
      </button>
      {wake === "on" && <span className="askbtn__ear" title="Listening for “Hey Tudumm”, on this device only"><Ear size={12} aria-label="Listening for Hey Tudumm" /></span>}
    </div>
  );
}

/** Turns "Hey Tudumm" on or off and says what happened. */
async function turnWake(on: boolean) {
  const w = await setWake(on);
  track("ask_wake_set", { on, state: w });
  toast(
    w === "blocked" ? "Your browser isn't letting me use the microphone. Allow it in the browser's settings for this site, then try again."
    : w === "failed" ? "I couldn't get ready to listen. Check your connection and microphone, then try again."
    : on ? "Done. Close this window and say “Hey Tudumm” whenever Tudumm is open on your screen." : "I'll stop listening for my name.",
  );
}

function Window({ path, woken, close }: { path: string; woken: boolean; close: () => void }) {
  const wake = useWake();
  const waking = wake === "on" || wake === "paused";
  const [msgs, setMsgs] = useState<Msg[]>(kept);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [hearing, setHearing] = useState(false);
  /** A spoken conversation: it listens again after each answer. */
  const [live, setLive] = useState(false);
  const talking = useRef(false);
  const quiet = useRef(0);
  const again = useRef(0);
  const [note, setNote] = useState<string | null>(null);
  const [sound, setSound] = useState(() => storage.get(SOUND) !== "0");
  const [hindi, setHindi] = useState(() => storage.get(LANG) === "hi");
  const reduced = useReducedMotion();
  const phone = useMedia("(max-width: 760px)");
  const name = useSession().me?.user.displayName?.trim().split(/\s+/)[0];
  const symbol = pageSymbol(path) ? decodeURIComponent(pageSymbol(path)!) : null;
  const box = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const alive = useRef(true);
  const asking = useRef<AbortController | null>(null);

  const keep = (f: (m: Msg[]) => Msg[]) => {
    kept = f(kept).slice(-30);
    if (alive.current) setMsgs(kept);
  };

  const hello = greeting(hindi, name, symbol);
  useEffect(() => {
    alive.current = true;
    if (woken) talk();
    else if (!greeted && !kept.length) say(0, hello, sound, reduced);
    greeted = true;
    return () => {
      alive.current = talking.current = false;
      window.clearTimeout(again.current);
      stop.current?.();
      asking.current?.abort();
      // a question that was still open has no answer to come back to
      kept = kept.filter((m) => m.a || m.failed);
      hush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // on a phone the keyboard would cover the greeting
    (phone ? box.current : input.current)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[aria-modal="true"]')) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  // the phone keyboard shrinks what can be seen: stay above it
  useEffect(() => {
    const v = window.visualViewport;
    const el = box.current;
    if (!phone || !v || !el) return;
    const fit = () => {
      el.style.height = `${v.height}px`;
      el.style.top = `${v.offsetTop}px`;
    };
    fit();
    v.addEventListener("resize", fit);
    v.addEventListener("scroll", fit);
    return () => {
      v.removeEventListener("resize", fit);
      v.removeEventListener("scroll", fit);
      el.style.height = el.style.top = "";
    };
  }, [phone]);
  // show the start of a new answer, not its end
  const last = msgs[msgs.length - 1];
  useEffect(() => {
    const el = log.current;
    const row = el?.lastElementChild as HTMLElement | null;
    if (el && row && last) el.scrollTo({ top: row.offsetTop - 12, behavior: reduced ? "auto" : "smooth" });
  }, [last?.id, last?.a, last?.failed, reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  const ask = async (raw: string, spoken = false) => {
    const q = raw.trim().slice(0, MAX);
    if (!q || busy) return;
    const aloud = sound || spoken;
    if (aloud) warm(true);
    hush();
    setNote(null);
    setText("");
    setBusy(true);
    const before = kept.filter((m) => m.a && m.a.topics[0] !== "care");
    const id = ++ids;
    keep((m) => [...m, { id, q }]);
    const ctrl = (asking.current = new AbortController());
    const slow = window.setTimeout(() => ctrl.abort(), 25_000);
    try {
      const a = await api<Answer>("/api/v1/ask", {
        signal: ctrl.signal,
        body: { q, page: symbol, symbols: before[before.length - 1]?.a?.symbols ?? [], turns: before.slice(-3).map((m) => ({ q: m.q, a: m.a!.answer })) },
      });
      if (!alive.current) return;
      track("ask", { topic: a.topics[0], by: a.by, spoken });
      say(id, a.answer, aloud, reduced, () => talking.current && hearSoon());
      if (a.topics[0] === "care") hangUp();
      keep((m) => m.map((x) => (x.id === id ? { ...x, a } : x)));
    } catch (e) {
      if (!alive.current) return;
      hangUp();
      keep((m) => m.map((x) => (x.id === id ? { ...x, failed: ctrl.signal.aborted ? "That took too long. Please try again." : errorText(e) } : x)));
    } finally {
      window.clearTimeout(slow);
      if (alive.current) setBusy(false);
    }
  };
  /** Ends the spoken conversation. An answer being read out carries on. */
  const hangUp = () => {
    talking.current = false;
    window.clearTimeout(again.current);
    setLive(false);
    stop.current?.();
  };
  const hear = () => {
    if (!alive.current || !talking.current || stop.current) return;
    setHearing(true);
    stop.current = listen(hindi ? "hi-IN" : "en-IN", (t) => alive.current && setText(t.slice(0, MAX)), (t, why) => {
      stop.current = null;
      if (!alive.current) return;
      setHearing(false);
      if (!talking.current) return setText("");
      if (t) {
        quiet.current = 0;
        return void askRef.current(t, true);
      }
      // one silence is thinking time; after a second, stop holding the microphone
      if (!why || why === SILENCE) {
        if (++quiet.current < 2) return hearSoon();
        why = "I'm still here. Tap Talk when you want to go on.";
      }
      hangUp();
      setNote(why);
    });
  };
  /** A short gap, so the microphone doesn't pick up the end of Tudumm's own voice. */
  const hearSoon = () => {
    window.clearTimeout(again.current);
    again.current = window.setTimeout(() => hearRef.current(), 350);
  };
  const talk = () => {
    hush();
    warm(true);
    setNote(null);
    setText("");
    quiet.current = 0;
    talking.current = true;
    setLive(true);
    track("ask_talk", { hindi });
    hear();
  };
  const hearRef = useRef(hear);
  hearRef.current = hear;
  const askRef = useRef(ask);
  askRef.current = ask;
  const rate = (m: Msg, good: boolean) => {
    keep((l) => l.map((x) => (x.id === m.id ? { ...x, rated: true } : x)));
    track("ask_rate", { good });
    api("/api/v1/ask/feedback", { body: { good, q: m.q, a: m.a!.answer, topics: m.a!.topics } }).then(
      () => toast(good ? "Thank you. Glad that helped." : "Thank you. This helps Tudumm get better."),
      (e) => toast(errorText(e)),
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(text);
  };
  const ideas = last?.a ? last.a.next : last ? [] : symbol ? [`What's going on with ${symbol}?`, `What points down for ${symbol}?`, "How is the market today?", "What does this page show?"] : ["How is the market today?", "Which stocks look strongest?", "Where is volume unusual?", "आज बाज़ार कैसा है?"];

  return (
    <section ref={box} className={`ask ${msgs.length ? "has-talk" : ""} ${live ? "is-live" : ""}`} role="dialog" aria-label="Ask Tudumm" tabIndex={-1}>
      <header className="ask__top">
        <Character busy={busy} hearing={hearing} big={!msgs.length || live} happy={!!last?.a && last.rated === true} />
        <div className="ask__who">
          <h2>Tudumm</h2>
          <Doing busy={busy} hearing={hearing} />
        </div>
        <div className="ask__acts">
          {canWake() && (
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-pressed={waking} disabled={wake === "loading"} aria-label="Listen for “Hey Tudumm”" title={waking ? "“Hey Tudumm” is on. It's heard on this device only" : "Wake me by saying “Hey Tudumm”. It's heard on this device only"} onClick={() => void turnWake(!waking)}>
              <Ear size={17} />
            </button>
          )}
          {canSpeak() && (
            <button
              type="button"
              className="btn btn--ghost btn--icon btn--sm"
              aria-pressed={sound}
              aria-label="Read answers aloud"
              title={sound ? "Answers are read aloud" : "Answers are silent"}
              onClick={() => {
                storage.set(SOUND, sound ? "0" : "1");
                setSound(!sound);
                if (sound) hush();
                else warm(true);
              }}
            >
              {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="ask__log" ref={log}>
        {!msgs.length && (
          <div className="ask__hello">
            <p>{hello}</p>
            {canWake() && !live ? (
              <button type="button" className="ask__wake" aria-pressed={waking} disabled={wake === "loading"} onClick={() => void turnWake(!waking)}>
                <Ear size={14} aria-hidden="true" />
                {wake === "loading" ? "Getting ready. The first time takes a moment…" : waking ? "“Hey Tudumm” is on. Tap to turn it off" : "Wake me by saying “Hey Tudumm”"}
              </button>
            ) : (
              <p className="t3">English, हिन्दी or Hinglish, spoken or typed.</p>
            )}
          </div>
        )}
        {msgs.map((m) => (
          <div key={m.id} className="ask__turn">
            <p className="ask__q">{m.q}</p>
            {m.a ? <Reply m={m} a={m.a} rate={rate} leave={phone ? close : undefined} /> : m.failed ? (
              <div className="ask__a">
                <p role="alert">{m.failed}</p>
                {m === last && (
                  <button type="button" className="btn btn--outline btn--sm" onClick={() => { keep((l) => l.filter((x) => x.id !== m.id)); void ask(m.q); }}>
                    Try again
                  </button>
                )}
              </div>
            ) : (
              <p className="ask__wait" aria-hidden="true"><i /><i /><i /></p>
            )}
          </div>
        ))}
      </div>

      {!msgs.length && !live && canListen() && (
        <button type="button" className="btn btn--primary ask__talk" onClick={talk}>
          <Mic size={17} aria-hidden="true" /> Talk to Tudumm
        </button>
      )}
      {ideas.length > 0 && !busy && !live && (
        <div className="ask__ideas" role="group" aria-label="Questions you can ask">
          {ideas.map((q) => (
            <button key={q} type="button" onClick={() => void ask(q)}>{q}</button>
          ))}
        </div>
      )}
      {note && <p className="ask__note" role="alert">{note}</p>}
      {live ? (
        <div className={`ask__live ${hearing ? "is-hearing" : ""}`}>
          <span className="ask__wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          <LiveLine text={text} busy={busy} hearing={hearing} skip={() => { hush(); hearSoon(); }} />
          <button type="button" className="ask__end" aria-label="End the conversation" onClick={() => { hush(); hangUp(); }}>
            <PhoneOff size={17} />
          </button>
        </div>
      ) : (
      <form className="ask__form" onSubmit={submit}>
        {canListen() && (
          <>
            <button type="button" className="ask__lang" aria-label={hindi ? "I'll speak in Hindi. Change to English" : "I'll speak in English. Change to Hindi"} title="Language you speak in" onClick={() => { storage.set(LANG, hindi ? "en" : "hi"); setHindi(!hindi); }}>
              {hindi ? "हि" : "En"}
            </button>
            <button type="button" className="ask__mic" aria-label="Talk to Tudumm" title="Talk to Tudumm. Your browser turns your speech into text" disabled={busy} onClick={talk}>
              <Mic size={18} />
            </button>
          </>
        )}
        <input ref={input} value={text} maxLength={MAX} onChange={(e) => setText(e.target.value)} placeholder="Ask about any stock…" aria-label="Your question" autoComplete="off" enterKeyHint="send" />
        <button type="submit" className="ask__send" aria-label="Ask" disabled={busy || !text.trim()}>
          <ArrowUp size={18} />
        </button>
      </form>
      )}
      <p className="ask__small">Tudumm is an AI guide and can be wrong. It explains data; it doesn't give investment advice.</p>
    </section>
  );
}

function Character({ busy, hearing, big, happy }: { busy: boolean; hearing: boolean; big: boolean; happy: boolean }) {
  const on = useTalk((s) => s.on);
  const mood: Mood = hearing ? "listening" : busy ? "thinking" : on ? "talking" : happy ? "happy" : "idle";
  const [wave, setWave] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setWave(false), 3_500);
    return () => window.clearTimeout(t);
  }, []);
  return <Stage mood={mood} view={big ? "full" : "half"} wave={wave && big} />;
}
/** What is happening in a spoken conversation. Tudumm can be interrupted. */
function LiveLine({ text, busy, hearing, skip }: { text: string; busy: boolean; hearing: boolean; skip: () => void }) {
  const on = useTalk((s) => s.on);
  if (on && !busy) return <button type="button" className="ask__skip" onClick={skip}>Tap to interrupt</button>;
  return <p aria-live="off">{hearing ? text || "I'm listening…" : busy ? "One moment…" : "…"}</p>;
}
function Doing({ busy, hearing }: { busy: boolean; hearing: boolean }) {
  const on = useTalk((s) => s.on);
  return <p role="status">{hearing ? "Listening…" : busy ? "Looking at the data…" : on ? "Talking" : "Your market friend"}</p>;
}

function Reply({ m, a, rate, leave }: { m: Msg; a: Answer; rate: (m: Msg, good: boolean) => void; leave?: () => void }) {
  const on = useTalk((s) => s.on && s.id === m.id);
  const shown = useTalk((s) => (s.id === m.id ? Math.min(s.shown, a.answer.length) : a.answer.length));
  useDataset();
  const care = a.topics[0] === "care";
  return (
    <div className="ask__a" onClick={on ? hush : undefined}>
      <p aria-hidden={on}>
        {a.answer.slice(0, shown)}
        {/* the rest keeps its place, so nothing jumps while Tudumm talks */}
        {shown < a.answer.length && <span className="ask__later">{a.answer.slice(shown)}</span>}
      </p>
      <p className="visually-hidden" aria-live="polite">{on ? a.answer : ""}</p>
      {a.symbols.length > 0 && (
        <ul className="ask__cards">
          {a.symbols.map((s) => <StockCard key={s} symbol={s} leave={leave} />)}
        </ul>
      )}
      <div className="ask__after">
        {a.links.map(([label, to]) => (to.startsWith("tel:") ? <a key={to} className="btn btn--primary btn--sm" href={to}>{label}</a> : <Link key={to} className="u-link" to={to} onClick={leave}>{label}</Link>))}
        {!care && (
          <span className="ask__rate">
            {m.rated ? <span className="t3">Thank you</span> : (
              <>
                <button type="button" aria-label="Good answer" title="Good answer. Sends this question and answer to Tudumm, without your name" onClick={() => rate(m, true)}><ThumbsUp size={14} /></button>
                <button type="button" aria-label="Bad answer" title="Bad answer. Sends this question and answer to Tudumm, without your name" onClick={() => rate(m, false)}><ThumbsDown size={14} /></button>
              </>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

/** Always from the live data on this page, never from what the AI wrote. */
function StockCard({ symbol, leave }: { symbol: string; leave?: () => void }) {
  const inst = getInstrument(symbol);
  const status = useStatuses()[symbol];
  if (!inst) return null;
  const m = mood(inst.signal);
  const s = isTrade(inst.signal) && status !== "sit_out" ? inst.signal : null;
  return (
    <li>
      <Link to={`/app/i/${encodeURIComponent(symbol)}`} className="ask__card" onClick={leave}>
        <MoodRing m={m} size={40} />
        <span className="ask__card-n">
          <b className="mono">{symbol}</b>
          <small>{m.label}</small>
        </span>
        <LivePrice inst={inst} showChange />
      </Link>
      {s && <LevelsRow inst={inst} s={s} />}
    </li>
  );
}
