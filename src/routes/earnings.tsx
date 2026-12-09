import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getWalletSummary, startDeposit, withdrawEarnings } from "@/lib/rawvault/balances";
import { getCreatorRevenue } from "@/lib/rawvault/platform-revenue";
import { errText, money } from "@/lib/rawvault/format";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/earnings")({
  component: EarningsPage,
});

type Summary = Awaited<ReturnType<typeof getWalletSummary>>;
type Books = Awaited<ReturnType<typeof getCreatorRevenue>>;

function EarningsPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [data, setData] = useState<Summary | null>(null);
  const [books, setBooks] = useState<Books | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function load() {
    return Promise.all([
      getWalletSummary().then(setData),
      getCreatorRevenue().then(setBooks).catch(() => setBooks(null)),
    ]).catch((e) => setError(errText(e)));
  }

  useEffect(() => {
    if (user) void load();
  }, [user?.id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the wallet…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;

  return (
    <Shell>
      <div className="flex max-w-xl flex-col gap-5">
        <header>
          <p className="text-xs tracking-widest text-faint uppercase">Wallet</p>
          <h1 className="mt-2 font-display text-5xl">Cash you can withdraw</h1>
          <p className="mt-3 text-sm text-muted">
            Deposits, sale earnings, and an 80% pack return land in one wallet. Earnings from a shipment stay pending until you enter a carrier and tracking number. A return is withdrawable immediately. New card deposits stay on hold for 7 days before withdrawal. Vault value is never cash.
          </p>
        </header>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {note ? <p className="text-sm text-muted">{note}</p> : null}
        <p className="font-display text-5xl tabular-nums">{money(data?.withdrawableCents)}</p>
        <p className="text-xs tracking-widest text-faint uppercase">Withdrawable</p>
        <p className="text-sm text-muted">
          Pending {money(data?.pendingCents)} · deposit hold {money(data?.heldCents)} · dispute freeze {money(data?.frozenCents)} · wallet {money(data?.balanceCents)}
        </p>
        <div className="flex flex-wrap gap-2">
          {[1000, 2500, 5000].map((cents) => (
            <Button
              key={cents}
              variant="line"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void startDeposit({ data: { cents, origin: window.location.origin } })
                  .then((res) => {
                    if (!res.ok) setError(res.error);
                    else window.location.assign(res.url);
                  })
                  .catch((e) => setError(errText(e)))
                  .finally(() => setBusy(false));
              }}
            >
              Deposit {money(cents)}
            </Button>
          ))}
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void withdrawEarnings()
                .then((res) => {
                  if (!res.ok) setError(res.error);
                  else setNote(`${money(res.amountCents)} sent toward your Stripe account.`);
                  return load();
                })
                .catch((e) => setError(errText(e)))
                .finally(() => setBusy(false));
            }}
          >
            Withdraw available
          </Button>
        </div>
        <ul className="divide-y divide-line border-t border-line">
          {data?.ledger.map((row) => (
            <li key={row.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <span>
                {row.kind} · {row.note}
              </span>
              <span className="tabular-nums">{money(row.amountCents)}</span>
            </li>
          ))}
        </ul>
        {books && books.ok ? (
          <section className="flex flex-col gap-3 border-t border-line pt-4">
            <h2 className="font-display text-3xl">Platform revenue</h2>
            <p className="text-sm text-muted">
              Pro charges from Stripe and Whop land in the platform Stripe balance (or the Whop balance) and pay out to the platform bank on that provider’s schedule. This ledger is the record of those charges and of the 10% fees. It does not move the money a second time.
            </p>
            <p className="text-sm text-muted">
              Subscriptions {money(books.subscriptionCents)} · fees withdrawable {money(books.withdrawableFeeCents)} · fees pending {money(books.pendingFeeCents)}
            </p>
            <p className="text-xs text-faint">
              A pack return’s 10% is withdrawable immediately. A pack ship or single-card sale’s 10% stays pending until a carrier and tracking number are saved. Seller withdrawals are separate and use Stripe Connect.
            </p>
            <ul className="divide-y divide-line border-t border-line">
              {books.lines.map((row) => (
                <li key={row.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span>
                    {row.kind} · {row.status}
                  </span>
                  <span className="tabular-nums">{money(row.amountCents)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Shell>
  );
}
