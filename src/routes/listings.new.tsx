import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CardPhoto, Shell } from "@/components/shell";
import { Button, controlClass, Field } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText, money } from "@/lib/rawvault/format";
import { listCard, quoteListing } from "@/lib/rawvault/listings";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/listings/new")({
  validateSearch: (search: Record<string, unknown>) => ({
    card: typeof search.card === "string" ? search.card : "",
  }),
  component: NewListingPage,
});

function NewListingPage() {
  const { card } = Route.useSearch();
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [top, setTop] = useState(0);
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user || !card) return;
    let cancel = false;
    quoteListing({ data: card })
      .then((res) => {
        if (cancel) return;
        if (!res.ok) setError(res.error);
        else {
          setTitle(res.title);
          setImage(res.image);
          setTop(res.topSoldCents);
          setPrice((res.topSoldCents / 100).toFixed(2));
        }
      })
      .catch((e) => {
        if (!cancel) setError(errText(e));
      });
    return () => {
      cancel = true;
    };
  }, [user?.id, card]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the card…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;

  return (
    <Shell>
      <div className="flex max-w-xl flex-col gap-5">
        <Link to="/listings" className="text-sm text-steel">
          Singles
        </Link>
        <header>
          <h1 className="font-display text-5xl">List this card</h1>
          <p className="mt-3 text-sm text-muted">
            Fixed price, at or under the top sold raw comp {top > 0 ? `(${money(top)})` : ""}. The card locks until you delist it or it sells. The person who holds it ships with a tracking number.
          </p>
        </header>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {!card ? <p className="text-sm text-muted">Open a vault card and choose List.</p> : null}
        {title ? (
          <>
            <CardPhoto src={image} alt={title} face={<span className="text-sm text-faint">No photo</span>} />
            <p className="text-sm">{title}</p>
            <Field label="Price">
              <input className={controlClass} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" />
            </Field>
            <Button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void listCard({ data: { vaultCardId: card, price } })
                  .then((res) => {
                    if (!res.ok) setError(res.error);
                    else void navigate({ to: "/listings/$id", params: { id: res.id } });
                  })
                  .catch((e) => setError(errText(e)))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Listing…" : "List for sale"}
            </Button>
          </>
        ) : null}
      </div>
    </Shell>
  );
}
