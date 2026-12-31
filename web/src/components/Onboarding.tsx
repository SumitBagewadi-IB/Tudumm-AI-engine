import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ExternalLink } from "lucide-react";
import { useConfig } from "../api/config";
import { consentApi } from "../api/endpoints";
import { ApiError, errorText } from "../api/client";
import { patchMe, refreshMe, requestSignOut, useSession } from "../api/session";
import { track } from "../api/events";
import type { Consent } from "../api/types";
import { PERSONAS, updateProfile, useProfile, type Persona } from "../engine/profile";
import { fmtMoney } from "../engine/format";
import { useFocusTrap } from "./hooks";
import { LogoMark } from "./Logo";

export function Onboarding({ initialStep = 0, onDone }: { initialStep?: number; onDone: () => void }) {
  const profile = useProfile();
  const [step, setStep] = useState(initialStep);
  const [persona, setPersona] = useState<Persona>(profile.persona);
  const [capital, setCapital] = useState(String(profile.capital));
  const [risk, setRisk] = useState(profile.riskPct);
  const last = 2;
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef);
  const session = useSession();
  const legal = useConfig().config?.legal ?? null;
  const signedIn = session.status === "signed_in";
  const consentOnly = initialStep === 2 && profile.onboarded;
  const [agree, setAgree] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [consentErr, setConsentErr] = useState<string | null>(null);

  useEffect(() => {
    boxRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    track("onboarding_step", { step, consentOnly });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const cap = Number(capital.replace(/[^0-9.]/g, ""));
  const capOk = Number.isFinite(cap) && cap > 0;
  const docs = consentDocs(legal, session.me?.pendingConsents ?? null);
  const allAgreed = docs.every((d) => agree[d.kind]);
  const canNext = step === 0 ? true : step === 1 ? capOk && risk > 0 : allAgreed && !saving;

  const saveProfile = (skipped: boolean) => {
    if (consentOnly) return;
    if (skipped) updateProfile({ onboarded: true });
    else updateProfile({ persona, capital: capOk ? cap : profile.capital, riskPct: risk, onboarded: true });
  };
  const finish = async () => {
    if (signedIn) {
      setSaving(true);
      setConsentErr(null);
      try {
        let last: { consents: Consent[]; pendingConsents: { kind: string; version: string }[] } | null = null;
        for (const d of docs) last = await consentApi.accept(d.kind, d.version);
        if (last) patchMe({ consents: last.consents, pendingConsents: last.pendingConsents });
      } catch (e) {
        if (e instanceof ApiError && e.code === "old_version" && (await refreshMe())) {
          setAgree({});
          setConsentErr("A document was updated while this page was open. Read the new version, tick it and continue.");
        } else setConsentErr(errorText(e));
        setSaving(false);
        return;
      }
      setSaving(false);
    }
    saveProfile(false);
    track("onboarding_complete", { skipped: false, signedIn, consentOnly });
    onDone();
  };
  const skip = () => {
    // Signed-in users must record the legal consents; skipping only skips the profile questions.
    if (signedIn) {
      setStep(last);
      return;
    }
    saveProfile(true);
    track("onboarding_complete", { skipped: true, signedIn });
    onDone();
  };

  return (
    <div className="modal" role="presentation">
      <div className="modal__box onb" role="dialog" aria-modal="true" aria-labelledby="onb-title" ref={boxRef}>
        <header className="onb__head">
          <LogoMark size={26} />
          {consentOnly ? (
            <span className="eyebrow">Updated terms</span>
          ) : (
            <div className="onb__progress mono" aria-label={`Step ${step + 1} of ${last + 1}`}>
              {[0, 1, 2].map((i) => (
                <span key={i} className={i <= step ? "is-on" : ""} />
              ))}
              <b>{step + 1} / {last + 1}</b>
            </div>
          )}
        </header>

        {step === 0 && (
          <section>
            <p className="eyebrow">Set up Tudumm</p>
            <h2 id="onb-title" className="onb__title serif">
              How do you <em>trade</em>?
            </h2>
            <p className="onb__lede">This sets which evidence you see first on each instrument. You still see every consideration. Change it any time.</p>
            <div className="onb__personas" role="radiogroup" aria-label="Trading style">
              {PERSONAS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={persona === p.id}
                  className="onb__persona"
                  onClick={() => setPersona(p.id)}
                  data-autofocus={persona === p.id ? "" : undefined}
                >
                  <span className="onb__persona-top">
                    <b>{p.label}</b>
                    {persona === p.id && <Check size={15} aria-hidden="true" />}
                  </span>
                  <span>{p.blurb}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {step === 1 && (
          <section>
            <p className="eyebrow">Risk</p>
            <h2 id="onb-title" className="onb__title serif">
              How much do you <em>risk</em> per trade?
            </h2>
            <p className="onb__lede">Used by the position sizer and the “Your risk” panel. {signedIn ? "Saved to your account." : "Stored only in this browser until you sign in."}</p>
            <div className="onb__grid">
              <label className="field">
                <span>Trading capital (₹)</span>
                <input
                  className="input mono"
                  inputMode="decimal"
                  value={capital}
                  onChange={(e) => setCapital(e.target.value)}
                  aria-invalid={!capOk}
                  data-autofocus=""
                />
              </label>
              <label className="field onb__risk">
                <span>
                  Risk per trade <b className="mono">{risk.toFixed(2)}%</b>
                </span>
                <input type="range" min={0.25} max={3} step={0.25} value={risk} onChange={(e) => setRisk(Number(e.target.value))} />
              </label>
            </div>
            <p className="onb__preview">
              {capOk ? (
                <>
                  Each consideration risks <b className="mono">{fmtMoney((cap * risk) / 100)}</b> if its Safe price is hit.
                  {risk > 2 && <span className="c-short"> Above 2% per trade, a normal losing streak cuts deep.</span>}
                </>
              ) : (
                <span className="c-short">Enter a capital amount above zero.</span>
              )}
            </p>
          </section>
        )}

        {step === 2 && (
          <section>
            <p className="eyebrow">{consentOnly ? "Please review" : "Before you start"}</p>
            <h2 id="onb-title" className="onb__title serif">
              Probability, <em>not promise</em>.
            </h2>
            <p className="onb__lede">
              Tudumm is in beta. Considerations are informational, not investment advice, and any consideration can lose money. Each price shows whether it is real-time or end of day.
              {signedIn ? " Your acceptance is recorded with your account." : " Signing in records your acceptance with your account."}
            </p>
            <div className="consents" role="group" aria-label="Legal documents">
              {docs.map((d, i) => (
                <label key={d.kind} className="consent">
                  <input
                    type="checkbox"
                    checked={!!agree[d.kind]}
                    onChange={(e) => setAgree((a) => ({ ...a, [d.kind]: e.target.checked }))}
                    data-autofocus={i === 0 ? "" : undefined}
                  />
                  <span className="consent__txt">
                    I've read and accept the{" "}
                    <a href={d.href} target="_blank" rel="noreferrer" className="u-link">
                      {d.label} <ExternalLink size={11} aria-hidden="true" />
                    </a>
                    <span className="consent__ver mono">version {d.version}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="onb__fine">
              {!allAgreed && (docs.length > 1 ? "Tick each box to continue. " : "Tick the box to continue. ")}
              {signedIn ? (
                <>
                  Don't agree?{" "}
                  {consentOnly && (
                    <>
                      You can download your data or delete your account in <Link className="u-link" to="/app/account">Account</Link>, or{" "}
                    </>
                  )}
                  <button type="button" className="u-link" onClick={() => requestSignOut()}>
                    {consentOnly ? "sign out" : "Sign out"}
                  </button>
                  .
                </>
              ) : (
                "You can view or withdraw consents any time in Account."
              )}
            </p>
            {consentErr && (
              <p className="form-err" role="alert">
                {consentErr}
              </p>
            )}
          </section>
        )}

        <footer className="onb__foot">
          {step < last && !consentOnly ? (
            <button type="button" className="btn btn--ghost btn--sm" onClick={skip}>
              {signedIn ? "Skip profile questions" : "Skip, use defaults"}
            </button>
          ) : (
            <span />
          )}
          <div className="onb__nav">
            {step > 0 && !consentOnly && (
              <button type="button" className="btn" onClick={() => setStep((s) => s - 1)}>
                Back
              </button>
            )}
            {step < last ? (
              <button type="button" className="btn btn--primary" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
                Next
              </button>
            ) : (
              <button type="button" className="btn btn--primary" disabled={!canNext} onClick={() => void finish()}>
                {saving ? "Saving…" : consentOnly ? "Accept and continue" : "Agree and open my feed"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

const DOC_META: { kind: "terms" | "risk_disclosure" | "privacy"; label: string; href: string; key: "termsVersion" | "riskVersion" | "privacyVersion" }[] = [
  { kind: "terms", label: "Terms of use", href: "/terms", key: "termsVersion" },
  { kind: "risk_disclosure", label: "Risk disclosure", href: "/risk", key: "riskVersion" },
  { kind: "privacy", label: "Privacy notice", href: "/privacy", key: "privacyVersion" },
];

/** The three required documents with their current versions (pending versions win when signed in). */
function consentDocs(
  legal: { termsVersion: string; riskVersion: string; privacyVersion: string } | null,
  pending: { kind: string; version: string }[] | null,
) {
  const docs = DOC_META.map((d) => ({ ...d, version: pending?.find((p) => p.kind === d.kind)?.version ?? legal?.[d.key] ?? "draft" }));
  // When signed in and some are already accepted, only ask for the outstanding ones.
  if (pending && pending.length) {
    const due = docs.filter((d) => pending.some((p) => p.kind === d.kind));
    if (due.length) return due;
  }
  return docs;
}
