// /nightly: join the free nightly list, confirm the address (?confirm=) or leave (?leave=).
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { useConfig } from "../api/config";
import { LegalLinks } from "../components/badges";
import { usePageTitle } from "../components/hooks";
import { Wordmark } from "../components/Logo";
import { NightlyForm, useNightlyOpen } from "../components/nightly";

type Did = "busy" | "on" | "waiting" | "off" | "bad" | "failed";
const SAY: Record<Did, [string, string]> = {
  busy: ["One moment…", ""],
  on: ["You're on the list", "The next list arrives on the next trading evening, usually by 8 pm."],
  waiting: ["You're in the queue", "The list is full right now. You'll start getting it as soon as a place opens."],
  off: ["You won't get the list any more", "We've deleted your address from it."],
  bad: ["This link is no longer valid", "You may have left the list, or the link is over 7 days old. You can join again below."],
  failed: ["That didn't work", "Check your connection and open the link again."],
};

export default function Nightly() {
  usePageTitle("/nightly");
  const [params, setParams] = useSearchParams();
  const [link] = useState(() => ({ confirm: params.get("confirm"), leave: params.get("leave") }));
  const [did, setDid] = useState<Did | null>(link.confirm || link.leave ? "busy" : null);
  const open = useNightlyOpen();
  const ready = useConfig().status !== "loading";
  useEffect(() => {
    const token = link.confirm ?? link.leave;
    if (!token) return;
    setParams({}, { replace: true }); // the secret in the link doesn't stay in the address bar
    api<{ waiting?: boolean }>(`/api/v1/nightly/${link.confirm ? "confirm" : "leave"}`, { body: { token } })
      .then((r) => setDid(link.leave ? "off" : r.waiting ? "waiting" : "on"))
      .catch((e) => setDid(e instanceof ApiError && e.status === 404 ? "bad" : "failed"));
  }, [link]); // eslint-disable-line react-hooks/exhaustive-deps
  const say = did && SAY[did];
  return (
    <div className="nlp">
      <Link to="/" aria-label="Tudumm home">
        <Wordmark height={28} />
      </Link>
      <main className="panel nlp__box">
        {say ? (
          <div role="status">
            <h1 className="serif">{say[0]}</h1>
            <p className="t2">{say[1]}</p>
          </div>
        ) : (
          <>
            <h1 className="serif">Tonight's list, in your inbox</h1>
            <p className="t2">After each close we test every NSE share. You get five that passed every test, with the price and how far each has moved.</p>
          </>
        )}
        {(!did || did === "bad") && (open ? <NightlyForm from="nightly" /> : ready && <p className="t2">Sign-ups for the email aren't open yet. The same list is on the site.</p>)}
        <p className="t3 nlp__note">Stocks to research, not advice to buy. Not investment advice.</p>
        <Link to="/app/opportunities" className="btn">
          See the latest list
        </Link>
      </main>
      <nav className="nlp__legal" aria-label="Legal">
        <LegalLinks />
      </nav>
    </div>
  );
}
