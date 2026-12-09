import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CardPhoto, Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getWalletSummary } from "@/lib/rawvault/balances";
import { errText, money } from "@/lib/rawvault/format";
import { cancelCardHold, delistCard, getListing, startCardPay, type ListingDetail } from "@/lib/rawvault/listings";
import { cashAvailable } from "@/lib/rawvault/wallet-math";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/listings/$id")({
  component: ListingPage,
});

function ListingPage() {
  const { id } = Route.useParams();
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [listing, setListing] = useState<ListingDetail | null>(null);
  const [spendable, setSpendable] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function load() {
    return Promise.all([
      getListing({ data: id }).then((res) => {
        if (!res.ok) setError(res.error);
        else setListing(res.listing);
      }),
      getWalletSummary().then((wallet) => {
        setSpendable(cashAvailable(wallet.balanceCents, 0, wallet.frozenCents).spendableCents);
      }),
    ]);
  }

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    load().catch((e) => {
      if (!cancel) setError(errText(e));
    });
    return () => {
      cancel = true;
    };
  }, [user?.id, id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the card…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;

  const walletPart = listing ? Math.min(spendable, listing.priceCents) : 0;
  const cardPart = listing ? Math.max(0, listing.priceCents - walletPart) : 0;

  return (
    <Shell>
      <div className="flex max-w-xl flex-col gap-5">
        <Link to="/listings" className="text-sm text-steel">
          All singles
        </Link>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {listing ? (
          <>
            <CardPhoto src={listing.image} alt={listing.title} face={<span className="text-sm text-faint">No photo</span>} />
            <header>
              <h1 className="font-display text-5xl">{listing.title}</h1>
              <p className="mt-2 text-sm text-muted">{listing.blurb}</p>
              <p className="mt-3 font-display text-4xl tabular-nums">{money(listing.priceCents)}</p>
              <p className="text-xs text-faint">{listing.sellerName}</p>
            </header>
            {listing.isSeller && listing.status === "open" ? (
              <Button
                variant="line"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void delistCard({ data: id })
                    .then((res) => {
                      if (!res.ok) setError(res.error);
                      else return load();
                    })
                    .catch((e) => setError(errText(e)))
                    .finally(() => setBusy(false));
                }}
              >
                {busy ? "Taking it down…" : "Delist"}
              </Button>
            ) : null}
            {!listing.isSeller && listing.status === "open" ? (
              <>
                <p className="text-sm text-muted">
                  Wallet pays {money(walletPart)}
                  {cardPart > 0 ? `, then the card pays ${money(cardPart)}` : ""}. Deposits still on hold can be spent. Frozen dispute funds cannot.
                </p>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void startCardPay({ data: { listingId: id, origin: window.location.origin } })
                      .then((res) => {
                        if (!res.ok) setError(res.error);
                        else window.location.assign(res.url);
                      })
                      .catch((e) => setError(errText(e)))
                      .finally(() => setBusy(false));
                  }}
                >
                  {busy ? "Starting checkout…" : cardPart > 0 ? "Pay with wallet and card" : "Pay from wallet"}
                </Button>
              </>
            ) : null}
            {listing.status === "held" && listing.orderId ? (
              <Button
                variant="line"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void cancelCardHold({ data: listing.orderId || "" })
                    .then((res) => {
                      if (!res.ok) setError(res.error);
                      else return load();
                    })
                    .catch((e) => setError(errText(e)))
                    .finally(() => setBusy(false));
                }}
              >
                Cancel this checkout
              </Button>
            ) : null}
            {listing.orderId && listing.status !== "open" ? (
              <Link to="/sales/$id" params={{ id: listing.orderId }} className="text-sm text-steel">
                Open the sale
              </Link>
            ) : null}
            {listing.status === "sold" ? <p className="text-sm text-muted">Sold.</p> : null}
            {listing.status === "closed" ? <p className="text-sm text-muted">The seller took this down.</p> : null}
          </>
        ) : null}
      </div>
    </Shell>
  );
}
