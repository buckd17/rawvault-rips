import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { Button, controlClass, Field } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText, money } from "@/lib/rawvault/format";
import { confirmCardPay, getCardSale, markCardShipped, type CardSale } from "@/lib/rawvault/listings";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/sales/$id")({
  component: SalePage,
});

function SalePage() {
  const { id } = Route.useParams();
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [sale, setSale] = useState<CardSale | null>(null);
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function load() {
    return getCardSale({ data: id }).then((res) => {
      if (!res.ok) setError(res.error);
      else setSale(res.sale);
    });
  }

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    const session = new URLSearchParams(window.location.search).get("session_id");
    const run = async () => {
      if (session) {
        const confirmed = await confirmCardPay({ data: session });
        if (!cancel && !confirmed.ok) setError(confirmed.error);
      }
      const res = await getCardSale({ data: id });
      if (cancel) return;
      if (!res.ok) setError(res.error);
      else setSale(res.sale);
    };
    run().catch((e) => {
      if (!cancel) setError(errText(e));
    });
    return () => {
      cancel = true;
    };
  }, [user?.id, id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the sale…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;

  return (
    <Shell>
      <div className="flex max-w-xl flex-col gap-5">
        <Link to="/shipments" className="text-sm text-steel">
          Shipments
        </Link>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {sale ? (
          <>
            <header>
              <p className="text-xs tracking-widest text-faint uppercase">{sale.status}</p>
              <h1 className="mt-2 font-display text-5xl">{sale.title}</h1>
              <p className="mt-2 text-sm text-muted">{money(sale.priceCents)}</p>
            </header>
            {sale.tracking ? (
              <p className="text-sm">
                {sale.carrier} {sale.tracking}
              </p>
            ) : null}
            {sale.shipper && sale.status === "paid" ? (
              <form
                className="panel grid gap-3 p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  setBusy(true);
                  void markCardShipped({ data: { orderId: id, carrier, tracking } })
                    .then((res) => {
                      if (!res.ok) setError(res.error);
                      else return load();
                    })
                    .catch((err) => setError(errText(err)))
                    .finally(() => setBusy(false));
                }}
              >
                <p className="font-display text-2xl">Ship this card</p>
                <p className="text-sm text-muted">
                  A tracking number is required. The seller’s 90% and the platform’s 10% stay pending until you save it.
                </p>
                <Field label="Carrier">
                  <input className={controlClass} value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="USPS" />
                </Field>
                <Field label="Tracking">
                  <input className={controlClass} value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="9400…" />
                </Field>
                <Button disabled={busy} type="submit">
                  {busy ? "Saving…" : "Mark shipped"}
                </Button>
              </form>
            ) : null}
            {sale.role === "buyer" && sale.status === "paid" ? (
              <p className="text-sm text-muted">The holder of the card still has to enter a carrier and tracking number. It will show here.</p>
            ) : null}
          </>
        ) : null}
      </div>
    </Shell>
  );
}
