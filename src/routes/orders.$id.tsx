import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { RipStage } from "@/components/rip-stage";
import { Button, controlClass, Field } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText, money } from "@/lib/rawvault/format";
import { confirmPackPay, getConnect, startConnect, startPackPay } from "@/lib/rawvault/connect";
import { payHouseCut } from "@/lib/rawvault/pay";
import {
  cancelDeal,
  dealLabel,
  getDeal,
  markPaid,
  markReceived,
  markShipped,
  postDealMessage,
  ripDeal,
  sellBack,
  type DealView,
  type RipCard,
} from "@/lib/rawvault/packs";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/orders/$id")({
  component: DealPage,
});

function DealPage() {
  const { id } = Route.useParams();
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [deal, setDeal] = useState<DealView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [live, setLive] = useState<RipCard[] | null>(null);
  const [play, setPlay] = useState(false);
  const [stripeReady, setStripeReady] = useState(false);
  const [cut, setCut] = useState(0);

  async function reload() {
    const res = await getDeal({ data: id });
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setDeal(res.deal);
    setError(null);
  }

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    const load = () => {
      getDeal({ data: id })
        .then((res) => {
          if (cancel) return;
          if (!res.ok) setError(res.error);
          else {
            setDeal(res.deal);
            setError(null);
          }
        })
        .catch((e) => {
          if (!cancel) setError(errText(e));
        });
    };
    load();
    getConnect()
      .then((state) => {
        if (!cancel) setStripeReady(state.configured);
      })
      .catch(() => undefined);
    const session = new URLSearchParams(window.location.search).get("session_id");
    if (session) {
      confirmPackPay({ data: session })
        .then(() => load())
        .catch((e) => {
          if (!cancel) setError(errText(e));
        });
    }
    const timer = window.setInterval(load, 8000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [user?.id, id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the deal…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await action();
      await reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  const seller = deal?.role === "seller";
  const stack = live ?? deal?.ripped ?? null;

  return (
    <Shell>
      <div className="flex flex-col gap-5">
        <Link to="/packs" className="text-sm text-muted">
          Packs
        </Link>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {!deal ? <p className="text-sm text-muted">Opening the deal…</p> : null}
        {deal ? (
          <>
            <header>
              <p className="text-xs tracking-widest text-faint uppercase">
                {seller ? `You sell · ${deal.buyerName}` : deal.sellerName} · {dealLabel(deal.status)}
              </p>
              <h1 className="mt-1 font-display text-5xl leading-tight">{deal.title}</h1>
              <p className="mt-2 text-sm tabular-nums">{money(deal.priceCents)}</p>
            </header>
            <section className="panel flex flex-col gap-2 p-4">
              <p className="text-xs tracking-widest text-faint uppercase">The seller handles it</p>
              <p className="text-sm">{deal.payNote}</p>
              <p className="text-sm text-muted">
                Ships from {deal.shipFrom}. {deal.shipNote}
              </p>
              <p className="text-xs text-faint">
                {stripeReady
                  ? "The card is charged in the app through Stripe. The seller is paid when they ship. Postage is still on them."
                  : "RawVault does not process the payment, buy the postage, or reply for anyone. Say what you need in the thread."}
              </p>
            </section>

            {seller && deal.status === "committed" && !stripeReady ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  disabled={busy != null}
                  onClick={() =>
                    void run("paid", async () => {
                      const res = await markPaid({ data: id });
                      if (!res.ok) throw new Error(res.error);
                    })
                  }
                >
                  {busy === "paid" ? "Saving…" : "Payment is in"}
                </Button>
                <Button
                  variant="line"
                  disabled={busy != null}
                  onClick={() =>
                    void run("cancel", async () => {
                      const res = await cancelDeal({ data: id });
                      if (!res.ok) throw new Error(res.error);
                    })
                  }
                >
                  Cancel
                </Button>
              </div>
            ) : null}
            {seller && deal.status === "committed" && stripeReady ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="line"
                  disabled={busy != null}
                  onClick={() =>
                    void run("connect", async () => {
                      const res = await startConnect({ data: window.location.origin });
                      if (!res.ok) throw new Error(res.error);
                      window.location.assign(res.url);
                    })
                  }
                >
                  Connect Stripe to get paid
                </Button>
                <Button
                  variant="line"
                  disabled={busy != null}
                  onClick={() =>
                    void run("cancel", async () => {
                      const res = await cancelDeal({ data: id });
                      if (!res.ok) throw new Error(res.error);
                    })
                  }
                >
                  Cancel
                </Button>
              </div>
            ) : null}
            {!seller && deal.status === "committed" && stripeReady ? (
              <Button
                disabled={busy != null}
                onClick={() =>
                  void run("pay", async () => {
                    const res = await startPackPay({ data: { orderId: id, origin: window.location.origin } });
                    if (!res.ok) throw new Error(res.error);
                    window.location.assign(res.url);
                  })
                }
              >
                {busy === "pay" ? "Opening checkout…" : `Pay ${money(deal.priceCents)} with card`}
              </Button>
            ) : null}
            {!seller && deal.status === "committed" ? (
              <Button
                variant="line"
                disabled={busy != null}
                onClick={() =>
                  void run("cancel", async () => {
                    const res = await cancelDeal({ data: id });
                    if (!res.ok) throw new Error(res.error);
                  })
                }
              >
                Cancel before they mark it paid
              </Button>
            ) : null}
            {!seller && deal.status === "committed" ? (
              <p className="text-sm text-muted">
                {stripeReady ? "Pay with card, then rip it here. They ship what came out." : "Once they mark the money in, you rip it here. Then they ship what came out."}
              </p>
            ) : null}
            {seller && deal.status === "paid" ? (
              <p className="text-sm text-muted">They rip it on this deal. Mail the stack after it opens. Don’t ship it sealed.</p>
            ) : null}
            {seller && deal.status === "ripped" ? (
              <form
                className="panel grid gap-3 p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run("ship", async () => {
                    const res = await markShipped({ data: { orderId: id, carrier, tracking, note } });
                    if (!res.ok) throw new Error(res.error);
                  });
                }}
              >
                <p className="font-display text-2xl">Ship what they pulled</p>
                <p className="text-sm text-muted">The rip is done. Pack those scanned cards and post the tracking. You buy the label.</p>
                <Field label="Carrier">
                  <input className={controlClass} value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="USPS" />
                </Field>
                <Field label="Tracking">
                  <input className={controlClass} value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="9400…" />
                </Field>
                <Field label="Note to the buyer" hint="Optional.">
                  <input className={controlClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Penny sleeve and a top loader." />
                </Field>
                <Button type="submit" disabled={busy != null}>
                  {busy === "ship" ? "Saving…" : "Mark shipped"}
                </Button>
              </form>
            ) : null}
            {deal.carrier ? (
              <section className="panel p-4">
                <p className="text-xs tracking-widest text-faint uppercase">Shipped by the seller</p>
                <p className="mt-2 text-sm">
                  {deal.carrier} · {deal.tracking}
                </p>
                {deal.shipUpdate ? <p className="mt-1 text-sm text-muted">{deal.shipUpdate}</p> : null}
              </section>
            ) : null}
            {!seller && deal.status === "shipped" ? (
              <Button
                disabled={busy != null}
                onClick={() =>
                  void run("received", async () => {
                    const res = await markReceived({ data: id });
                    if (!res.ok) throw new Error(res.error);
                  })
                }
              >
                {busy === "received" ? "Saving…" : "The box is here"}
              </Button>
            ) : null}
            {!seller && deal.status !== "sellback" && deal.status !== "cancelled" && (deal.status === "paid" || play) ? (
              <RipStage
                title={deal.title}
                cards={stack}
                run={cut}
                ripping={busy === "rip"}
                onOpen={
                  deal.status === "paid" && !live
                    ? () =>
                        void run("rip", async () => {
                          const res = await ripDeal({ data: id });
                          if (!res.ok) throw new Error(res.error);
                          setLive(res.cards);
                          setPlay(true);
                        })
                    : undefined
                }
                onDone={() => setPlay(false)}
              />
            ) : null}
            {!seller && stack && !play ? (
              <section className="flex flex-col gap-3">
                <h2 className="font-display text-2xl">What you pulled</h2>
                <p className="text-sm text-muted">The seller ships this stack. It is already in your vault.</p>
                <ul className="divide-y divide-line border-t border-line">
                  {stack.map((card) => (
                    <li key={card.id} className="flex items-center justify-between gap-3 py-3">
                      <span className="min-w-0 truncate text-sm">{card.title}</span>
                      <span className="shrink-0 text-xs text-faint">{card.tier}</span>
                    </li>
                  ))}
                </ul>
                <Button
                  variant="line"
                  onClick={() => {
                    setCut((n) => n + 1);
                    setPlay(true);
                  }}
                >
                  Watch the rip
                </Button>
                <Link to="/vault" className="text-sm text-steel">
                  Vault
                </Link>
              </section>
            ) : null}
            {!seller && deal.status === "ripped" && !play ? (
              <section className="panel flex flex-col gap-3 p-4">
                <p className="font-display text-2xl">Don’t want them?</p>
                <p className="text-sm text-muted">
                  Sell the whole stack back for {money(deal.refundCents)}. That’s 80% of {money(deal.priceCents)}. The other {money(deal.houseCents)} is paid inside the app from the seller’s balance.
                </p>
                <p className="text-xs text-faint">
                  The cards go back to the seller. They don’t ship. They pay the 20% from their balance in the app.
                </p>
                <Button
                  variant="line"
                  disabled={busy != null}
                  onClick={() =>
                    void run("sellback", async () => {
                      const res = await sellBack({ data: id });
                      if (!res.ok) throw new Error(res.error);
                      setPlay(false);
                      setLive(null);
                    })
                  }
                >
                  {busy === "sellback" ? "Sending them back…" : `Sell back · ${money(deal.refundCents)}`}
                </Button>
              </section>
            ) : null}
            {deal.status === "sellback" ? (
              <section className="panel flex flex-col gap-3 p-4">
                <p className="font-display text-2xl">Sell-back</p>
                <p className="text-sm">
                  Buyer gets {money(deal.refundCents)} from you. The {money(deal.houseCents)} cut is paid from your in-app balance.
                </p>
                <p className="text-xs text-faint">
                  Cards are back in your vault if you are the seller. Don’t ship them. The cut stays in the app until it is paid out.
                </p>
                {seller && !deal.housePaid && !deal.cardPaid ? (
                  <Button
                    disabled={busy != null}
                    onClick={() =>
                      void run("settle", async () => {
                        const res = await payHouseCut({ data: id });
                        if (!res.ok) throw new Error(res.error);
                      })
                    }
                  >
                    {busy === "settle" ? "Paying…" : `Pay ${money(deal.houseCents)} from balance`}
                  </Button>
                ) : null}
                {deal.cardPaid ? <p className="text-sm text-muted">80% goes back to the card. The 20% stays with the house.</p> : null}
                {deal.housePaid && !deal.cardPaid ? <p className="text-sm text-muted">The 20% is paid into house profit.</p> : null}
              </section>
            ) : null}

            {seller && deal.checklist ? (
              <section>
                <h2 className="font-display text-2xl">
                  {deal.status === "sellback"
                    ? "Back in your vault"
                    : deal.status === "paid" || deal.status === "committed"
                      ? "What you sealed"
                      : "Mail this stack"}
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {deal.status === "sellback"
                    ? "The buyer sold the stack back. These cards are in your vault again. Don’t mail them."
                    : deal.status === "paid" || deal.status === "committed"
                      ? "They don’t see the names until the rip. After that, you ship these cards."
                      : "This is what came out. Send these. Don’t swap in something else."}
                </p>
                <ul className="mt-2 divide-y divide-line border-t border-line">
                  {deal.checklist.map((card) => (
                    <li key={card.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                      <span className="min-w-0 truncate">{card.title}</span>
                      <span className="shrink-0 text-xs text-faint">{card.tier}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {deal.status !== "cancelled" ? (
              <section className="flex flex-col gap-3">
                <h2 className="font-display text-2xl">Thread</h2>
                {deal.messages.length === 0 ? (
                  <p className="text-sm text-muted">
                    {seller
                      ? "Tell them when you can ship, and answer questions here. Nobody from RawVault is on this thread."
                      : "Ask the seller about payment and the box. They handle both."}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {deal.messages.map((message) => (
                      <li
                        key={message.id}
                        className={message.mine ? "panel ml-8 p-3 text-sm" : "panel mr-8 bg-subtle p-3 text-sm"}
                      >
                        {message.body}
                      </li>
                    ))}
                  </ul>
                )}
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = body;
                    void run("msg", async () => {
                      const res = await postDealMessage({ data: { orderId: id, body: text } });
                      if (!res.ok) throw new Error(res.error);
                      setBody("");
                    });
                  }}
                >
                  <label className="sr-only" htmlFor="deal-body">
                    Message
                  </label>
                  <textarea
                    id="deal-body"
                    className="h-24 w-full rounded-sm border border-line bg-bg px-3 py-2 text-sm"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder={seller ? "I ship tomorrow." : "Paid. Tracking when you have it."}
                  />
                  <Button type="submit" variant="line" disabled={busy != null || body.trim().length === 0}>
                    {busy === "msg" ? "Sending…" : "Send"}
                  </Button>
                </form>
              </section>
            ) : (
              <p className="text-sm text-muted">Cancelled. The cards go back on the floor if the pack was still sealed.</p>
            )}
          </>
        ) : null}
      </div>
    </Shell>
  );
}
