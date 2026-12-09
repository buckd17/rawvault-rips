import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CaseGrid, HouseAd, Shell, type FolderMeta } from "@/components/shell";
import { buttonClasses } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getDesk } from "@/lib/rawvault/api";
import { errText, money, signedMoney } from "@/lib/rawvault/format";
import type { DeskData } from "@/lib/rawvault/types";
import { useClientReady } from "@/lib/rawvault/use-ready";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const authed = ready && !isPending && Boolean(user);
  return <Shell>{authed ? <Desk /> : <Pitch />}</Shell>;
}

function Pitch() {
  return (
    <div className="flex flex-col gap-8">
      <section className="grid items-center gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="cover-glow mx-auto w-full max-w-60">
          <img src="/cover.jpg" alt="RawVault Rips in neon chrome type on a gold cracked-ice card." />
        </div>
        <div>
          <p className="kicker">RawVault Rips</p>
          <h1 className="mt-3 font-display text-5xl leading-none md:text-6xl">Your cards. Your packs.</h1>
          <p className="mt-4 text-base text-muted">
            RawVault is the collection. Scan what you own, see what the stack is worth, then build a pack from those cards and put it up for someone else to buy. You take the money. You ship the box.
          </p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Link to="/login" className={buttonClasses("primary")}>
              Open your vault
            </Link>
            <Link to="/sample" className={buttonClasses("line")}>
              See a card
            </Link>
          </div>
        </div>
      </section>
      <ol className="grid gap-3 sm:grid-cols-3">
        <li className="panel p-4">
          <p className="kicker">1</p>
          <p className="mt-2 font-display text-2xl">Vault</p>
          <p className="mt-1 text-sm text-muted">Every card you scan lives in one collection, with what you paid and what it’s worth.</p>
        </li>
        <li className="panel p-4">
          <p className="kicker">2</p>
          <p className="mt-2 font-display text-2xl">Value</p>
          <p className="mt-1 text-sm text-muted">Who it is, what the book says it’s worth, then the live eBay and Whatnot search.</p>
        </li>
        <li className="panel p-4">
          <p className="kicker">3</p>
          <p className="mt-2 font-display text-2xl">Packs</p>
          <p className="mt-1 text-sm text-muted">Seal cards from the vault. Another collector buys the pack. You ship what they rip.</p>
        </li>
      </ol>
      <CaseGrid />
      <p className="text-xs text-faint">
        Desk values are a stored band, not a live bid. Open eBay or Whatnot on any card before you buy or sell.
      </p>
    </div>
  );
}

function Desk() {
  const { user, isPending } = useCurrentUserState();
  const [data, setData] = useState<DeskData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    getDesk()
      .then((d) => {
        if (!cancel) setData(d);
      })
      .catch((e) => {
        if (!cancel) setError(errText(e));
      });
    return () => {
      cancel = true;
    };
  }, [user?.id]);

  if (isPending) return <p className="text-sm text-muted">Opening your vault…</p>;
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;
  if (error) return <p className="text-sm text-down">{error}</p>;
  if (!data) return <p className="text-sm text-muted">Opening your vault…</p>;

  const left = Math.max(0, data.plan.scanCap - data.plan.scansUsed);
  const meta: FolderMeta = {
    "/scan": `${left} left today`,
    "/vault": data.totals.cards === 1 ? "1 entry" : `${data.totals.cards} entries`,
    "/alerts": data.hits.length === 0 ? "Quiet" : data.hits.length === 1 ? "1 tripped" : `${data.hits.length} tripped`,
    "/packs": "Buy or sell",
    "/packs/new": "From the vault",
    "/sample": "Worked example",
    "/pricing": data.plan.billing === "creator" ? "Creator" : data.plan.pro ? "Pro is on" : "Free plan",
  };

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="kicker">Collection</p>
          <h1 className="mt-2 font-display text-5xl tabular-nums">{money(data.totals.valueCents)}</h1>
          <p className="mt-2 text-sm text-muted">
            {data.totals.cards} {data.totals.cards === 1 ? "card" : "cards"}
            {data.totals.plCents != null ? (
              <span className={cn("ml-2", data.totals.plCents >= 0 ? "text-up" : "text-down")}>
                {signedMoney(data.totals.plCents)} vs cost
              </span>
            ) : (
              <span> · add what you paid to see profit and loss</span>
            )}
          </p>
          <p className="mt-2 text-xs text-faint tabular-nums">
            {data.plan.scanCap >= 100000
              ? "Unlimited adds"
              : `${left} of ${data.plan.scanCap} adds left today`}
            {data.plan.pro ? "" : ` · vault ${data.plan.vaultCount}/${data.plan.vaultCap}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <Link to="/vault" className={buttonClasses("primary")}>
            Open vault
          </Link>
          <Link to="/packs/new" className={buttonClasses("line")}>
            Build a pack
          </Link>
        </div>
      </header>

      {data.plan.billing === "preview" ? (
        <p className="text-sm text-muted">
          Pro is unlocked on this account without a card. Stripe replaces that button when billing is connected.
        </p>
      ) : null}
      {!data.plan.pro ? <HouseAd /> : null}

      <section className="grid gap-3 sm:grid-cols-2">
        <Link to="/vault" className="panel flex flex-col gap-2 p-4">
          <p className="kicker">Vault</p>
          <p className="font-display text-3xl">
            {data.totals.cards} {data.totals.cards === 1 ? "card" : "cards"}
          </p>
          <p className="text-sm text-muted">The collection. Cost, value, and what you can still seal.</p>
        </Link>
        <Link to="/packs" className="panel flex flex-col gap-2 p-4">
          <p className="kicker">Packs</p>
          <p className="font-display text-3xl">For sale</p>
          <p className="text-sm text-muted">Build one from scanned cards. Other people buy it. You ship.</p>
        </Link>
      </section>

      <CaseGrid meta={meta} />

      {data.hits.length > 0 ? (
        <section>
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl">Tripped</h2>
            <Link to="/alerts" className="text-sm text-steel">
              Alerts
            </Link>
          </div>
          <ul className="mt-2 divide-y divide-line border-t border-line">
            {data.hits.map((hit) => (
              <li key={hit.id}>
                <Link to="/holding/$id" params={{ id: hit.id }} className="flex items-center justify-between gap-3 py-3">
                  <span className="text-sm">{hit.title}</span>
                  <span className="shrink-0 text-sm tabular-nums text-muted">
                    {money(hit.valueCents)} {hit.kind} {money(hit.targetCents)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <div className="flex items-center justify-between">
          <h2 className="font-display text-2xl">In the vault</h2>
          <Link to="/vault" className="text-sm text-steel">
            Vault
          </Link>
        </div>
        {data.recent.length === 0 ? (
          <div className="panel mt-3 flex flex-col items-start gap-3 p-4">
            <p className="text-sm text-muted">The collection is empty. Add a card you own, then build a pack from it.</p>
            <div className="flex flex-wrap gap-2">
              <Link to="/scan" className={buttonClasses("primary")}>
                Add a card
              </Link>
              <Link to="/packs" className={buttonClasses("line")}>
                See packs
              </Link>
            </div>
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-line border-t border-line">
            {data.recent.map((row) => (
              <li key={row.id}>
                <Link to="/read/$id" params={{ id: row.id }} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0 truncate text-sm">{row.title}</span>
                  <span className="shrink-0 text-sm tabular-nums text-muted">
                    {row.identified ? "On the book" : "Unread"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
