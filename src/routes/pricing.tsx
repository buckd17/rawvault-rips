import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { Button, buttonClasses } from "@/components/ui/button";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { confirmCheckout, getPlan, openBillingPortal, startCheckout } from "@/lib/rawvault/api";
import { getConnect, refreshConnect, startConnect, type ConnectState } from "@/lib/rawvault/connect";
import { errText, money } from "@/lib/rawvault/format";
import { FREE_PACKS, FREE_SCANS, FREE_VAULT, MONTHLY_CENTS, PRO_PACKS, PRO_SCANS, YEARLY_CENTS } from "@/lib/rawvault/limits";
import { getProfit, payoutProfit } from "@/lib/rawvault/pay";
import { getHouse } from "@/lib/rawvault/packs";
import type { PlanInfo } from "@/lib/rawvault/types";
import { useClientReady } from "@/lib/rawvault/use-ready";
import { WHOP_CHECKOUT_URL, linkWhop } from "@/lib/rawvault/whop";

export const Route = createFileRoute("/pricing")({
  component: PricingPage,
});

function PricingPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<"month" | "year" | "house" | "whop" | "portal" | null>(null);
  const [profit, setProfit] = useState<{
    heldCents: number;
    paidCents: number;
    pendingFeeCents: number;
    subscriptionCents: number;
    payout: string;
  } | null>(null);
  const [stripe, setStripe] = useState<ConnectState | null>(null);
  const [houseMine, setHouseMine] = useState(false);
  const signedOut = ready && !isPending && !user;

  useEffect(() => {
    if (!ready || !user) return;
    let cancel = false;
    const session = new URLSearchParams(window.location.search).get("session_id");
    const run = async () => {
      if (session) {
        const confirmed = await confirmCheckout({ data: session });
        if (!cancel && !confirmed.ok) setError(confirmed.error);
        if (!cancel && confirmed.ok) setNote("Pro is on. Stripe confirmed the subscription.");
      }
      const next = await getPlan();
      if (!cancel) setPlan(next);
      const desk = await getHouse();
      if (!cancel) setHouseMine(desk.mine);
      const connect = window.location.search.includes("connect=") ? await refreshConnect() : await getConnect();
      if (!cancel && connect && "configured" in connect) setStripe(connect);
      if (desk.mine) {
        const books = await getProfit();
        if (!cancel && books.ok) {
          setProfit({
            heldCents: books.heldCents,
            paidCents: books.paidCents,
            pendingFeeCents: books.pendingFeeCents,
            subscriptionCents: books.subscriptionCents,
            payout: books.payout,
          });
        }
      }
    };
    run().catch((e) => {
      if (!cancel) setError(errText(e));
    });
    return () => {
      cancel = true;
    };
  }, [ready, user?.id]);

  async function connectStripe() {
    setBusy("house");
    setError(null);
    try {
      const res = await startConnect({ data: window.location.origin });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      window.location.assign(res.url);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function upgrade(interval: "month" | "year") {
    setBusy(interval);
    setError(null);
    try {
      const res = await startCheckout({ data: { interval, origin: window.location.origin } });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.url) {
        window.location.assign(res.url);
        return;
      }
      setNote("Creator account. Pro is already on.");
      setPlan(await getPlan());
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function manage() {
    setBusy("portal");
    setError(null);
    try {
      const res = await openBillingPortal({ data: window.location.origin });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      window.location.assign(res.url);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function linkExistingWhop() {
    setBusy("whop");
    setError(null);
    try {
      const res = await linkWhop();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNote("Whop membership linked. Pro is on.");
      setPlan(await getPlan());
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function payout() {
    setBusy("house");
    setError(null);
    try {
      const res = await payoutProfit();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNote(`${money(res.amountCents)} marked recorded on the platform ledger${res.payout ? ` (${res.payout})` : ""}. Stripe still pays the platform bank on its own schedule.`);
      const books = await getProfit();
      if (books.ok) {
        setProfit({
          heldCents: books.heldCents,
          paidCents: books.paidCents,
          pendingFeeCents: books.pendingFeeCents,
          subscriptionCents: books.subscriptionCents,
          payout: books.payout,
        });
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  const proSources = [
    plan?.sources.stripe ? "Stripe" : "",
    plan?.sources.whop ? "Whop" : "",
  ].filter(Boolean);

  return (
    <Shell dock>
      <div className="flex flex-col gap-6">
        <header className="max-w-xl">
          <p className="text-xs tracking-widest text-faint uppercase">Pricing</p>
          <h1 className="mt-2 font-display text-5xl">Pay for a bigger book.</h1>
          <p className="mt-3 text-sm text-muted">
            Free is enough to scan a stack and see what it’s worth. Pro is more scans, a larger vault, alerts, and export.
          </p>
        </header>
        {note ? <p className="text-sm text-muted">{note}</p> : null}
        {error ? <p className="text-sm text-down">{error}</p> : null}
        <div className="grid gap-4 md:grid-cols-2">
          <article className="panel p-4">
            <h2 className="font-display text-3xl">Free</h2>
            <p className="mt-2 font-display text-4xl">$0</p>
            <ul className="mt-4 space-y-2 text-sm text-muted">
              <li>{FREE_SCANS} scans a day</li>
              <li>{FREE_VAULT} vault entries</li>
              <li>{FREE_PACKS} open packs on the floor</li>
              <li>Catalog match and sourced raw comps when the desks answer</li>
              <li>eBay and Whatnot search on every card</li>
              <li>Sponsor bar</li>
            </ul>
          </article>
          <article className="panel p-4">
            <h2 className="font-display text-3xl">Pro</h2>
            <p className="mt-2 font-display text-4xl">
              {money(MONTHLY_CENTS)}
              <span className="text-lg text-muted"> / mo</span>
            </p>
            <p className="mt-1 text-sm text-muted">or {money(YEARLY_CENTS)} a year.</p>
            <ul className="mt-4 space-y-2 text-sm text-muted">
              <li>{PRO_SCANS} scans a day, fair use</li>
              <li>Low, average, and high when sourced comps exist</li>
              <li>Price alerts, CSV export, no sponsor bar</li>
              <li>{PRO_PACKS} open packs on the floor</li>
              <li>Vault up to 2,000 entries</li>
            </ul>
            <div className="mt-4 flex flex-col gap-2">
              {plan?.sources.creator ? (
                <p className="text-sm">Creator account. Pro is on and this account is not billed.</p>
              ) : plan?.pro ? (
                <>
                  <p className="text-sm">You’re on Pro{proSources.length ? ` via ${proSources.join(" and ")}` : ""}.</p>
                  {plan.sources.stripe ? (
                    <Button variant="line" full disabled={busy != null} onClick={() => void manage()}>
                      {busy === "portal" ? "Opening billing…" : "Manage or cancel in Stripe"}
                    </Button>
                  ) : null}
                </>
              ) : signedOut ? (
                <Link to="/login" className={buttonClasses("primary", true)}>
                  Sign in to start Pro
                </Link>
              ) : (
                <>
                  <Button full disabled={busy != null || !user} onClick={() => upgrade("month")}>
                    {busy === "month" ? "Opening checkout…" : `Pay with card · ${money(MONTHLY_CENTS)} / mo`}
                  </Button>
                  <Button variant="line" full disabled={busy != null || !user} onClick={() => upgrade("year")}>
                    {busy === "year" ? "Opening checkout…" : `Pay with card · ${money(YEARLY_CENTS)} / yr`}
                  </Button>
                  <a className={buttonClasses("line", true)} href={WHOP_CHECKOUT_URL} target="_blank" rel="noreferrer">
                    Buy on Whop
                  </a>
                  <Button variant="ghost" full disabled={busy != null || !user} onClick={() => void linkExistingWhop()}>
                    {busy === "whop" ? "Checking Whop…" : "Already bought on Whop? Link it"}
                  </Button>
                  <p className="text-xs text-faint">
                    Linking uses the email on this account and checks Whop from the server. Checkout on Whop should use that same email.
                  </p>
                </>
              )}
            </div>
          </article>
        </div>
        <p className="text-xs text-faint">
          Card pages link out to eBay search. A partner campaign id is added only when one is configured. Apple Pay and Google Pay show up in Stripe Checkout when the account and the device allow them.
        </p>
        {user ? (
          <section className="panel flex flex-col gap-3 p-4">
            <h2 className="font-display text-2xl">Stripe Connect</h2>
            <p className="text-sm text-muted">
              Sellers connect a Stripe account. The buyer pays the pack by card. After it ships, that money transfers to the seller. Pro fees stay on the platform subscription.
            </p>
            {stripe?.accountId ? (
              <p className="text-sm">
                {stripe.chargesEnabled ? "Charges are on." : "Finish onboarding before you can be paid."}{" "}
                {stripe.payoutsEnabled ? "Payouts are on." : "Payouts are not on yet."}
              </p>
            ) : (
              <p className="text-sm text-muted">{stripe?.configured ? "No account connected yet." : "Add STRIPE_SECRET_KEY to turn this on."}</p>
            )}
            <Button disabled={busy != null || !stripe?.configured} onClick={() => void connectStripe()}>
              {stripe?.accountId ? "Update Stripe account" : "Connect Stripe"}
            </Button>
          </section>
        ) : null}
        {user && houseMine && profit ? (
          <section className="panel flex flex-col gap-3 p-4">
            <h2 className="font-display text-2xl">Platform revenue</h2>
            <p className="text-sm text-muted">
              Subscriptions {money(profit.subscriptionCents)} already sit on the platform Stripe or Whop balance. Fees withdrawable {money(profit.heldCents)}. Fees pending a tracking number {money(profit.pendingFeeCents)}. Marking fees recorded does not start a transfer. Stripe pays the platform bank on its own payout schedule.
              {profit.payout ? ` Note on file: ${profit.payout}.` : ""}
            </p>
            <p className="text-xs text-faint">Already marked recorded: {money(profit.paidCents)}</p>
            <Button disabled={busy != null || profit.heldCents < 1} onClick={() => void payout()}>
              {busy === "house" ? "Marking…" : "Mark withdrawable fees recorded"}
            </Button>
          </section>
        ) : null}
      </div>
    </Shell>
  );
}
