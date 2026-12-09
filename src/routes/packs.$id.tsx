import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { Wax } from "@/components/wax";
import { Button } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText, money } from "@/lib/rawvault/format";
import { commitPack, dealLabel, getPack, mixLine, pullPack, type PackDetail } from "@/lib/rawvault/packs";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/packs/$id")({
  component: PackPage,
});

function PackPage() {
  const { id } = Route.useParams();
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const [pack, setPack] = useState<PackDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"buy" | "pull" | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    getPack({ data: id })
      .then((res) => {
        if (cancel) return;
        if (!res.ok) setError(res.error);
        else setPack(res.pack);
      })
      .catch((e) => {
        if (!cancel) setError(errText(e));
      });
    return () => {
      cancel = true;
    };
  }, [user?.id, id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the pack…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  async function buy() {
    setBusy("buy");
    setError(null);
    try {
      const res = await commitPack({ data: { id, buyerName: user?.displayName ?? "" } });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      void navigate({ to: "/orders/$id", params: { id: res.orderId } });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  async function pull() {
    setBusy("pull");
    setError(null);
    try {
      const res = await pullPack({ data: id });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      void navigate({ to: "/packs" });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Shell>
      <div className="flex flex-col gap-5">
        <Link to="/packs" className="text-sm text-muted">
          Packs
        </Link>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {!pack ? <p className="text-sm text-muted">Opening the pack…</p> : null}
        {pack ? (
          <div className="grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)] md:items-start">
            <Wax window={pack.window} label={pack.makerName} />
            <div className="flex flex-col gap-4">
              <div>
                <p className="text-xs tracking-widest text-faint uppercase">
                  {pack.makerName} · ships from {pack.shipFrom}
                </p>
                <h1 className="mt-1 font-display text-5xl leading-tight">{pack.title}</h1>
                <p className="mt-2 text-sm text-muted">
                  {pack.cardCount} {pack.cardCount === 1 ? "card" : "cards"} · {mixLine(pack.chase, pack.insert, pack.base)} · {dealLabel(pack.status)}
                </p>
                {pack.blurb ? <p className="mt-3 text-sm">{pack.blurb}</p> : null}
              </div>
              <p className="font-display text-4xl tabular-nums">{money(pack.priceCents)}</p>
              <section className="panel flex flex-col gap-2 p-4">
                <p className="text-xs tracking-widest text-faint uppercase">Seller handles this</p>
                <p className="text-sm">{pack.payNote}</p>
                <p className="text-sm text-muted">{pack.shipNote}</p>
                <p className="text-xs text-faint">
                  RawVault does not charge a card or print a label. You pay the seller. After they confirm it, you rip the pack on the deal. If you don’t want the cards, sell the stack back for 80% before they ship. The other 20% goes to the house.
                </p>
              </section>
              {pack.role === "visitor" && pack.status === "open" ? (
                <Button onClick={() => void buy()} disabled={busy != null}>
                  {busy === "buy" ? "Committing…" : `Commit to buy · ${money(pack.priceCents)}`}
                </Button>
              ) : null}
              {pack.role === "visitor" && pack.status !== "open" ? (
                <p className="text-sm text-muted">This pack is not open.</p>
              ) : null}
              {pack.role === "buyer" && pack.orderId ? (
                <Link to="/orders/$id" params={{ id: pack.orderId }} className="text-sm text-steel">
                  Open the deal
                </Link>
              ) : null}
              {pack.role === "maker" ? (
                <div className="flex flex-col gap-3">
                  {pack.bookCents != null ? (
                    <p className="text-sm text-muted tabular-nums">Your book inside: {money(pack.bookCents)}. Buyers do not see it.</p>
                  ) : null}
                  {pack.orderId ? (
                    <Link to="/orders/$id" params={{ id: pack.orderId }} className="text-sm text-steel">
                      Open the deal — you ship it
                    </Link>
                  ) : null}
                  {pack.status === "open" ? (
                    <Button variant="line" onClick={() => void pull()} disabled={busy != null}>
                      {busy === "pull" ? "Pulling…" : "Pull the pack"}
                    </Button>
                  ) : null}
                  {pack.cards ? (
                    <ul className="divide-y divide-line border-t border-line">
                      {pack.cards.map((card) => (
                        <li key={card.id} className="flex items-center justify-between gap-3 py-3">
                          <span className="min-w-0">
                            <span className="block truncate text-sm">{card.title}</span>
                            <span className="block text-xs text-faint">
                              {card.tier}
                              {card.windowed ? " · window" : ""}
                            </span>
                          </span>
                          <span className="shrink-0 text-sm tabular-nums text-muted">{money(card.valueCents)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Shell>
  );
}
