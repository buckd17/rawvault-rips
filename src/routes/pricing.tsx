import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { Button, buttonClasses } from "@/components/ui/button";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { confirmCheckout, getPlan, startCheckout } from "@/lib/rawvault/api";
import { getConnect, refreshConnect, startConnect, type ConnectState } from "@/lib/rawvault/connect";
import { cashAppLabel } from "@/lib/rawvault/cashapp";
import { errText, money } from "@/lib/rawvault/format";
import { FREE_PACKS, FREE_SCANS, FREE_VAULT, MONTHLY_CENTS, PRO_PACKS, PRO_SCANS, YEARLY_CENTS } from "@/lib/rawvault/limits";
import { addBalance, getProfit, getWallet, payPro, payoutProfit } from "@/lib/rawvault/pay";
import { getHouse } from "@/lib/rawvault/packs";
import type { PlanInfo } from "@/lib/rawvault/types";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/pricing")({
  component: PricingPage,
});

function PricingPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<"month" | "year" | "house" | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [profit, setProfit] = useState<{ heldCents: number; paidCents: number } | null>(null);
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
        if (!cancel && confirmed.ok) setNote("Pro is on. Billing is live.");
      }
      const next = await getPlan();
      if (!cancel) setPlan(next);
      const desk = await getHouse();
      if (!cancel) setHouseMine(desk.mine);
      const connect = window.location.search.includes("connect=") ? await refreshConnect() : await getConnect();
      if (!cancel && connect && "configured" in connect) setStripe(connect);
      const wallet = await getWallet();
      if (!cancel) setBalance(wallet.balanceCents);
      const books = await getProfit();
      if (!cancel) setProfit({ heldCents: books.heldCents, paidCents: books.paidCents });
    };
    run().catch((e) => {
      if (!cancel) setError(errText(e));
    });
    return () => {
      cancel = true;
    };
  }, [ready, user?.id]);

  async function fund(cents: number) {
    setBusy("house");
    setError(null);
    try {
      const res = await addBalance({ data: cents });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setBalance(res.balanceCents);
      setNote("Added to your balance.");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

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
      if (stripe?.configured) {
        const res = await startCheckout({ data: { interval, origin: window.location.origin } });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        if (res.url) {
          window.location.assign(res.url);
          return;
        }
        setNote("Creator account. Nothing was charged.");
        setPlan(await getPlan());
        return;
      }
      const res = await payPro({ data: interval });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setBalance(res.balanceCents);
      setNote("Pro is paid from your balance. That fee is house profit.");
      setPlan(await getPlan());
      const books = await getProfit();
      setProfit({ heldCents: books.heldCents, paidCents: books.paidCents });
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
      setNote(`${money(res.amountCents)} paid out to ${res.payout}.`);
      const books = await getProfit();
      setProfit({ heldCents: books.heldCents, paidCents: books.paidCents });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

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
              <li>Name, set, and desk value</li>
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
            <p className="mt-1 text-sm text-muted">or {money(YEARLY_CENTS)} a year — two months on the house.</p>
            <ul className="mt-4 space-y-2 text-sm text-muted">
              <li>{PRO_SCANS} scans a day, fair use</li>
              <li>Low, average, and high on every card</li>
              <li>Price alerts, CSV export, no sponsor bar</li>
              <li>{PRO_PACKS} open packs on the floor</li>
              <li>Vault up to 2,000 entries</li>
            </ul>
            <div className="mt-4 flex flex-col gap-2">
              {plan?.billing === "creator" ? (
                <p className="text-sm">Creator account. No fee and no limits. Payouts on this page are yours.</p>
              ) : plan?.pro ? (
                <p className="text-sm">You’re on Pro. Paid from your balance.</p>
              ) : signedOut ? (
                <Link to="/login" className={buttonClasses("primary", true)}>
                  Sign in to start Pro
                </Link>
              ) : (
                <>
                  <Button full disabled={busy != null || !user} onClick={() => upgrade("month")}>
                    {busy === "month" ? "Opening checkout…" : stripe?.configured ? `Pay with card · ${money(MONTHLY_CENTS)} / mo` : `Pay from balance · ${money(MONTHLY_CENTS)} / mo`}
                  </Button>
                  <Button variant="line" full disabled={busy != null || !user} onClick={() => upgrade("year")}>
                    {busy === "year" ? "Opening checkout…" : stripe?.configured ? `Pay with card · ${money(YEARLY_CENTS)} / yr` : `Pay from balance · ${money(YEARLY_CENTS)} / yr`}
                  </Button>
                </>
              )}
            </div>
          </article>
        </div>
        <p className="text-xs text-faint">
          PSA, eBay, and Beckett buttons on a read open those desks. They are ready for affiliate ids when you have them.
        </p>
        {user ? (
          <section className="panel flex flex-col gap-3 p-4">
            <h2 className="font-display text-2xl">Stripe Connect</h2>
            <p className="text-sm text-muted">
              Sellers connect a Stripe account. The buyer pays the pack by card. After it ships, that money transfers to the seller. Pro fees and the 20% on a sell-back stay on the platform.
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
        {user && !stripe?.configured ? (
          <section className="panel flex flex-col gap-3 p-4">
            <h2 className="font-display text-2xl">Balance</h2>
            <p className="font-display text-4xl tabular-nums">{balance == null ? "—" : money(balance)}</p>
            <p className="text-sm text-muted">Stripe is off, so Pro and the 20% can still be paid from this balance.</p>
            <div className="flex flex-wrap gap-2">
              {[1000, 2500, 5000].map((cents) => (
                <Button key={cents} variant="line" disabled={busy != null} onClick={() => void fund(cents)}>
                  Add {money(cents)}
                </Button>
              ))}
            </div>
          </section>
        ) : null}
        {user && houseMine ? (
          <section className="panel flex flex-col gap-3 p-4">
            <h2 className="font-display text-2xl">Profit</h2>
            <p className="text-sm text-muted">
              Card payments land in Stripe. This number is the house share already recorded in the app. Paying it out marks it sent to {cashAppLabel()}.
            </p>
            <p className="font-display text-4xl tabular-nums">{profit ? money(profit.heldCents) : "—"}</p>
            <p className="text-xs text-faint">Already paid out: {profit ? money(profit.paidCents) : "—"}</p>
            <Button disabled={busy != null || !profit || profit.heldCents < 1} onClick={() => void payout()}>
              {busy === "house" ? "Paying out…" : `Pay out to ${cashAppLabel()}`}
            </Button>
          </section>
        ) : null}
      </div>
    </Shell>
  );
}
