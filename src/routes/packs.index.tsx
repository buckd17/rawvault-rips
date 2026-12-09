import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { buttonClasses } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText, money } from "@/lib/rawvault/format";
import { dealLabel, getFloor, type FloorData } from "@/lib/rawvault/packs";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/packs/")({
  component: PacksPage,
});

function PacksPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [data, setData] = useState<FloorData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    getFloor()
      .then((res) => {
        if (!cancel) setData(res);
      })
      .catch((e) => {
        if (!cancel) setError(errText(e));
      });
    return () => {
      cancel = true;
    };
  }, [user?.id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the floor…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  return (
    <Shell>
      <div className="flex flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-xl">
            <p className="kicker">Packs</p>
            <h1 className="mt-1 font-display text-5xl">Stacks people can buy.</h1>
            <p className="mt-2 text-sm text-muted">
              Every pack is cards from someone’s vault. They scanned them, sealed them, and set the price. You pay that person. They ship. RawVault does not take the money.
            </p>
          </div>
          <Link to="/packs/new" className={buttonClasses("primary")}>
            Build a pack
          </Link>
        </header>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {!data ? <p className="text-sm text-muted">Opening the floor…</p> : null}
        {data && data.floor.length === 0 ? (
          <p className="panel p-4 text-sm text-muted">
            Nothing for sale yet. Build one from cards in your vault and it sits here until someone buys it.
          </p>
        ) : null}
        {data && data.floor.length > 0 ? (
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.floor.map((pack) => (
              <li key={pack.id}>
                <Link to="/packs/$id" params={{ id: pack.id }} className="panel block p-4">
                  <p className="text-xs tracking-widest text-faint uppercase">
                    {pack.makerName} · ships from {pack.shipFrom}
                  </p>
                  <p className="mt-2 font-display text-3xl leading-tight">{pack.title}</p>
                  <p className="mt-2 text-sm text-muted">
                    {pack.cardCount} cards · {pack.makerName}
                  </p>
                  <p className="mt-2 text-sm tabular-nums">{money(pack.priceCents)}</p>
                  <p className="mt-1 text-xs text-faint">Guaranteed minimum {money(pack.floorCents)}</p>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {data ? (
          <section className="flex flex-col gap-3">
            <h2 className="font-display text-3xl">Yours</h2>
            {data.listings.length === 0 ? (
              <p className="text-sm text-muted">No packs yet. Add cards to the vault, then build one.</p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {data.listings.map((pack) => (
                  <li key={pack.id} className="flex items-center justify-between gap-3 py-3">
                    <Link to="/packs/$id" params={{ id: pack.id }} className="min-w-0">
                      <p className="truncate text-sm">{pack.title}</p>
                      <p className="text-xs text-faint">
                        {pack.cardCount} {pack.cardCount === 1 ? "card" : "cards"} · {dealLabel(pack.orderStatus ?? pack.status)}
                      </p>
                    </Link>
                    <span className="shrink-0 text-sm tabular-nums">{money(pack.priceCents)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
        {data && data.deals.length > 0 ? (
          <section>
            <h2 className="font-display text-3xl">Deals</h2>
            <ul className="mt-2 divide-y divide-line border-t border-line">
              {data.deals.map((deal) => (
                <li key={deal.id}>
                  <Link to="/orders/$id" params={{ id: deal.id }} className="flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm">{deal.title}</span>
                      <span className="block text-xs text-faint">
                        {deal.role === "buyer" ? deal.who : "You are the seller"} · {dealLabel(deal.status)}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm tabular-nums">{money(deal.priceCents)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Shell>
  );
}
