// One payment on a page that prints cleanly, or saves as a PDF.
import { Link, useParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { billingApi } from "../../api/endpoints";
import { openSignIn, useSession } from "../../api/session";
import { useApi } from "../../api/useApi";
import { LogoMark } from "../../components/Logo";
import { paidText, planName } from "../../components/pay";
import { useDocumentTitle } from "../../components/hooks";

export default function Receipt() {
  useDocumentTitle("Receipt · Tudumm");
  const { id } = useParams();
  const s = useSession();
  const signedIn = s.status === "signed_in";
  const p = useApi(signedIn ? "me:payments" : null, billingApi.payments, { staleMs: 30_000 });
  const x = p.data?.items.find((i) => i.id === id);
  if (!signedIn)
    return (
      <p className="panel tr__msg">
        Sign in to see this receipt.{" "}
        <button type="button" className="u-link" onClick={() => openSignIn("Sign in with the account you paid from.")}>
          Sign in
        </button>
      </p>
    );
  if (!p.data) return <p className="panel tr__msg t2">{p.error ? "The receipt didn't load. Refresh the page to try again." : "Loading…"}</p>;
  if (!x)
    return (
      <p className="panel tr__msg">
        This account has no such payment. <Link className="u-link" to="/app/account">Back to Account</Link>
      </p>
    );
  return (
    <div className="rcpt">
      <section className="panel rcpt__page" aria-label="Receipt">
        <header>
          <LogoMark size={30} />
          <h1 className="serif">Payment receipt</h1>
        </header>
        <dl>
          <div><dt>For</dt><dd>Tudumm {planName(x.plan)}, 30 days</dd></div>
          <div><dt>Amount</dt><dd className="mono">{paidText(x)}</dd></div>
          <div><dt>Paid on</dt><dd>{new Date(x.at).toLocaleString("en-IN", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kolkata" })}</dd></div>
          <div><dt>Status</dt><dd>{x.status === "refunded" ? "Refunded" : x.status === "captured" ? "Paid" : "Paid, not added to a plan"}</dd></div>
          <div><dt>Account</dt><dd>{s.me?.user.email}</dd></div>
          <div><dt>Payment number</dt><dd className="mono">{x.ref}</dd></div>
        </dl>
        <p className="t3">This shows that Tudumm received your payment. It isn't a tax invoice: the payment company emails that when it applies.</p>
      </section>
      <div className="tr__acts rcpt__acts">
        <button type="button" className="btn btn--primary" onClick={() => window.print()}>
          <Printer size={15} aria-hidden="true" /> Print or save as PDF
        </button>
        <Link className="btn btn--ghost" to="/app/account">
          Back to Account
        </Link>
      </div>
    </div>
  );
}
