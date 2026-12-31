// Refer a friend: the link, a WhatsApp message, and what it has earned.
import { Copy, Gift } from "lucide-react";
import { referralApi } from "../api/endpoints";
import { useConfig } from "../api/config";
import { track } from "../api/events";
import { useSession } from "../api/session";
import { useApi } from "../api/useApi";
import { inviteText, whatsappUrl } from "../engine/share";
import { WhatsAppIcon } from "./share";
import { copyText } from "./Strikes";

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

export function InviteCard({ from }: { from: string }) {
  const signedIn = useSession().status === "signed_in";
  const on = !!useConfig().config?.flags?.referrals && signedIn;
  const q = useApi(on ? "me:referrals" : null, referralApi.get, { staleMs: 60_000 });
  const d = q.data;
  if (!on || (!d && q.error)) return null;
  return (
    <section className="panel invite" aria-label="Invite a friend">
      <Gift size={20} aria-hidden="true" />
      <div className="invite__txt">
        <b>Invite a friend. You both get Intermediate free.</b>
        <p>
          Your friend's free trial lasts {d?.friendDays ?? 14} days instead of 7. You get {d?.rewardDays ?? 7} free days when they start it. No card needed for either of you.
        </p>
        {d && (
          <p className="invite__n">
            {d.joined === 0 ? `Up to ${d.perYear} friends count each year.` : `${people(d.joined)} joined, ${d.started} started the trial. You've earned ${d.earnedDays} days.`}
            {d.waitingDays > 0 && ` ${d.waitingDays} more days are saved for when your current plan ends.`}
            {d.joined > 0 && d.left === 0 && " You've reached this year's limit. Friends still get their longer trial."}
          </p>
        )}
        <input className="input mono invite__link" readOnly aria-label="Your invite link" value={d?.link ?? "Making your link…"} onFocus={(e) => e.target.select()} />
      </div>
      <div className="invite__act">
        <a className={`btn btn--wa ${d ? "" : "is-off"}`} aria-disabled={!d} href={d ? whatsappUrl(inviteText(d.link, d.friendDays)) : undefined} target="_blank" rel="noopener noreferrer" onClick={() => d && track("invite_share", { from, via: "whatsapp" })}>
          <WhatsAppIcon size={15} /> Invite on WhatsApp
        </a>
        <button
          type="button"
          className="btn"
          disabled={!d}
          onClick={() => {
            void copyText(d!.link, "Invite link copied");
            track("invite_share", { from, via: "copy" });
          }}
        >
          <Copy size={14} aria-hidden="true" /> Copy link
        </button>
      </div>
    </section>
  );
}

/** For someone who opened a friend's link: what they get, until they sign in. */
export function InvitedNote() {
  const on = useConfig().config?.flags?.referrals;
  const s = useSession().status;
  if (!on || s === "signed_in" || !wasInvited()) return null;
  return (
    <p className="invited" role="note">
      <Gift size={16} aria-hidden="true" /> A friend invited you. Create your account in this browser and your free Intermediate trial lasts 14 days instead of 7.
    </p>
  );
}

/** The server remembers the invite in a cookie this page can't read; this note is only for the wording. */
const KEY = "tudumm.invited.v1";
export function wasInvited(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get("utm_source") === "friend") window.localStorage.setItem(KEY, String(Date.now()));
    return Date.now() - Number(window.localStorage.getItem(KEY) ?? 0) < 30 * 86_400_000;
  } catch {
    return false;
  }
}
