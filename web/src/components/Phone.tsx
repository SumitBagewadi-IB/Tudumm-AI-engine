// Tudumm on this phone or computer: add it to the home screen, get notifications while it is closed.
import { useState, type ReactNode } from "react";
import { BellRing, Check, Share, Smartphone, SquarePlus, X } from "lucide-react";
import { errorText } from "../api/client";
import { answered, install, isPhone, sendTest, turnOff, turnOn, usePhone } from "../api/phone";
import { useSession } from "../api/session";
import { toast } from "./ui";

async function enable(from: string) {
  try {
    await turnOn(from);
  } catch (e) {
    toast(errorText(e));
  }
}

const AppleSteps = () => (
  <ol className="phone__steps">
    <li>
      Tap <Share size={14} aria-hidden="true" /> <b>Share</b> in your browser. It may be behind the <b>•••</b> button.
    </li>
    <li>
      Scroll down and tap <SquarePlus size={14} aria-hidden="true" /> <b>Add to Home Screen</b>.
    </li>
    <li>Open Tudumm from the new icon and sign in there.</li>
  </ol>
);

/** How to put Tudumm on this device, whatever the browser allows. */
export function InstallRow({ from }: { from: string }) {
  const { install: how } = usePhone();
  const phone = isPhone();
  if (how === "installed") return <Row icon={<Check size={16} className="c-long" aria-hidden="true" />} title="Tudumm is installed here" />;
  return (
    <Row
      icon={<Smartphone size={16} aria-hidden="true" />}
      title={phone ? "Add Tudumm to your home screen" : "Install Tudumm on this computer"}
      action={how === "ready" ? <button type="button" className="btn btn--sm btn--primary" onClick={() => void install(from)}>Install</button> : undefined}
    >
      {how === "ready" ? (
        "It opens like any other app. Nothing to download from a store."
      ) : how === "ios" ? (
        <AppleSteps />
      ) : how === "other-browser" ? (
        "This page is open inside another app. Open tudumm.in in Chrome or Safari to install it."
      ) : phone ? (
        "Open your browser's menu and choose Add to Home screen or Install app."
      ) : (
        "In Chrome or Edge, use the install icon in the address bar. On a phone, open tudumm.in and add it to your home screen."
      )}
    </Row>
  );
}

export function PushRow({ from }: { from: string }) {
  const { push } = usePhone();
  const [sending, setSending] = useState(false);
  if (push === "hidden") return null;
  const test = async () => {
    setSending(true);
    try {
      await sendTest();
      toast("Sent. It should arrive within a few seconds.");
    } catch (e) {
      toast(errorText(e));
    } finally {
      setSending(false);
    }
  };
  return (
    <Row
      icon={<BellRing size={16} className={push === "on" ? "c-long" : undefined} aria-hidden="true" />}
      title={push === "on" ? "Notifications are on for this device" : "Notifications on this device"}
      action={
        push === "on" ? (
          <>
            <button type="button" className="btn btn--sm" disabled={sending} onClick={() => void test()}>
              {sending ? "Sending…" : "Send a test"}
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => void turnOff().catch((e) => toast(errorText(e)))}>
              Turn off
            </button>
          </>
        ) : push === "off" || push === "busy" ? (
          <button type="button" className="btn btn--sm btn--primary" disabled={push === "busy"} onClick={() => void enable(from)}>
            {push === "busy" ? "One moment…" : "Turn on"}
          </button>
        ) : undefined
      }
    >
      {push === "blocked"
        ? "They're blocked for tudumm.in. Allow them in your browser's settings for this site, then come back here."
        : push === "needs-install"
          ? "iPhone and iPad allow these only after Tudumm is on your home screen. Follow the steps above, then turn them on from there."
          : "Your price alerts, new considerations and plan reminders, even when Tudumm is closed."}
    </Row>
  );
}

function Row({ icon, title, action, children }: { icon: ReactNode; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="phone__row">
      {icon}
      <div>
        <b>{title}</b>
        {children && <div className="phone__sub">{children}</div>}
      </div>
      {action && <div className="phone__act">{action}</div>}
    </div>
  );
}

/** Shown once an alert has been made: that is when being told on this device makes sense. */
export function PushOffer() {
  const { ask } = usePhone();
  const signedIn = useSession().status === "signed_in";
  if (!ask || !signedIn) return null;
  return (
    <aside className="pushask" aria-label="Notifications on this device">
      <BellRing size={18} aria-hidden="true" />
      <p>
        <b>Get this alert on this device too?</b> It arrives even when Tudumm is closed.
      </p>
      <button
        type="button"
        className="btn btn--sm btn--primary"
        onClick={() => {
          void enable("alert");
          answered();
        }}
      >
        Turn on
      </button>
      <button type="button" className="btn btn--sm btn--ghost btn--icon" aria-label="Not now" onClick={answered}>
        <X size={15} />
      </button>
    </aside>
  );
}
