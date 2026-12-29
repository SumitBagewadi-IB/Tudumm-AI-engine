// Sign-up for the free nightly list. Shown only while the nightly_email flag is on.
import { useRef, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { api, ApiError } from "../api/client";
import { useConfig } from "../api/config";
import { track } from "../api/events";
import { firstSource } from "../api/source";
import { Turnstile, type TurnstileHandle } from "./Turnstile";

export const useNightlyOpen = () => useConfig().config?.flags?.nightly_email === true;

export function NightlyForm({ from }: { from: string }) {
  const cfg = useConfig();
  const siteKey = cfg.caps.turnstile ? (cfg.config?.turnstileSiteKey ?? null) : null;
  const [email, setEmail] = useState("");
  const [agree, setAgree] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const ts = useRef<TurnstileHandle>(null);
  if (state === "sent")
    return (
      <p className="nl__done" role="status">
        <Check size={18} aria-hidden="true" />
        <span>
          <b>Check your inbox.</b> Tap the link we sent to {email} and you're on the list. If it isn't there, look in spam.
        </span>
      </p>
    );
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setErr("Enter your email address.");
    if (!agree) return setErr("Tick the box so we can email you.");
    if (siteKey && !token) return setErr("Wait a moment for the human check, then try again.");
    setState("busy");
    try {
      await api("/api/v1/nightly", { body: { email, consent: true, source: firstSource().source, ...(token ? { turnstileToken: token } : {}) } });
      track("nightly_join", { from });
      setState("sent");
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "That didn't work. Please try again.");
      setState("idle");
      ts.current?.reset();
    }
  };
  return (
    <form className="nl__form" onSubmit={(e) => void send(e)} noValidate onFocus={() => setTouched(true)}>
      <div className="nl__row">
        <input className="input" type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" aria-label="Email address" value={email} onChange={(e) => setEmail(e.target.value.trim())} aria-invalid={!!err || undefined} />
        <button type="submit" className="btn btn--primary" disabled={state === "busy"}>
          {state === "busy" ? "Sending…" : "Send me the list"}
        </button>
      </div>
      <label className="nl__ok">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>Email me the nightly list each trading evening. I can stop at any time with one tap.</span>
      </label>
      {siteKey && touched && <Turnstile ref={ts} siteKey={siteKey} onToken={setToken} />}
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
    </form>
  );
}

export function NightlyCard({ from }: { from: string }) {
  if (!useNightlyOpen()) return null;
  return (
    <section className="panel nl" aria-label="The nightly list by email">
      <div>
        <h2 className="nl__title serif">Tonight's list, in your inbox</h2>
        <p className="t2">Five NSE shares that passed every test, each trading evening. Free, and no account needed.</p>
      </div>
      <NightlyForm from={from} />
    </section>
  );
}
