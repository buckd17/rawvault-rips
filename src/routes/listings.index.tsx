import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CardPhoto, Shell } from "@/components/shell";
import { controlClass } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText, money } from "@/lib/rawvault/format";
import { searchListings, type ListingCard } from "@/lib/rawvault/listings";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/listings/")({
  component: ListingsPage,
});

function ListingsPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ListingCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    const handle = window.setTimeout(() => {
      searchListings({ data: q.trim() })
        .then((next) => {
          if (!cancel) setRows(next);
        })
        .catch((e) => {
          if (!cancel) setError(errText(e));
        });
    }, 200);
    return () => {
      cancel = true;
      window.clearTimeout(handle);
    };
  }, [user?.id, q]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening singles…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;

  return (
    <Shell>
      <div className="flex flex-col gap-5">
        <header className="max-w-xl">
          <p className="text-xs tracking-widest text-faint uppercase">Singles</p>
          <h1 className="mt-2 font-display text-5xl">One card, one price.</h1>
          <p className="mt-3 text-sm text-muted">
            Verified raw cards from someone’s vault. The price cannot sit above the top sold raw comp. Wallet balance pays first. A card covers whatever is left.
          </p>
        </header>
        <input
          className={controlClass}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search player, set, year, number"
          aria-label="Search listings"
        />
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {rows && rows.length === 0 ? <p className="text-sm text-muted">No cards match.</p> : null}
        <ul className="grid gap-3 sm:grid-cols-2">
          {rows?.map((row) => (
            <li key={row.id}>
              <Link to="/listings/$id" params={{ id: row.id }} className="panel flex gap-3 p-3">
                <div className="w-16 shrink-0">
                  <CardPhoto src={row.image} alt="" face={<span className="text-xs text-faint">Card</span>} />
                </div>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{row.title}</span>
                  <span className="mt-1 block text-xs text-muted">
                    {[row.year, row.setName, row.cardNumber].filter(Boolean).join(" · ")}
                  </span>
                  <span className="mt-2 block font-display text-2xl tabular-nums">{money(row.priceCents)}</span>
                  <span className="block text-xs text-faint">{row.sellerName}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </Shell>
  );
}
