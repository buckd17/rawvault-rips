import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CardPhoto, Shell, SlabFace } from "@/components/shell";
import { Button, controlClass, Field } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { deleteHolding, getHolding, repriceHolding, updateHolding } from "@/lib/rawvault/api";
import { ebayActiveUrl, ebaySoldUrl, whatnotUrl } from "@/lib/rawvault/affiliates";
import { centsToInput, errText, money } from "@/lib/rawvault/format";
import type { Holding } from "@/lib/rawvault/types";
import { RAW_CONDITIONS } from "@/lib/rawvault/value-math";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/holding/$id")({
  component: HoldingPage,
});

function HoldingPage() {
  const { id } = Route.useParams();
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const [card, setCard] = useState<Holding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  function reload() {
    return getHolding({ data: id }).then((res) => {
      if (!res.ok) setError(res.error);
      else setCard(res.card);
    });
  }

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    getHolding({ data: id })
      .then((res) => {
        if (cancel) return;
        if (!res.ok) setError(res.error);
        else setCard(res.card);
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
        <p className="text-sm text-muted">Opening the card…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  return (
    <Shell>
      <Link to="/vault" className="text-sm text-muted">
        Vault
      </Link>
      {error ? <p className="mt-3 text-sm text-down">{error}</p> : null}
      {!card && !error ? <p className="mt-3 text-sm text-muted">Opening the card…</p> : null}
      {card ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <CardPhoto
            src={card.image}
            alt={card.title}
            face={
              <SlabFace
                year={card.year}
                setName={card.setName}
                player={card.player || card.title}
                cardNumber={card.cardNumber}
                parallel={card.parallel}
              />
            }
          />
          <div className="flex flex-col gap-4">
            <header>
              <h1 className="font-display text-4xl">{card.title}</h1>
              {card.slab ? (
                <p className="mt-2 text-sm">RawVault is for raw cards. This one looks like a slab, so it is not priced.</p>
              ) : card.market?.source === "sourced" && (card.market.compCount ?? 0) > 0 ? (
                <p className="mt-2 font-display text-4xl tabular-nums">{money(card.manualCents ?? card.market.avg ?? card.valueCents)}</p>
              ) : card.manualCents != null ? (
                <p className="mt-2 font-display text-4xl tabular-nums">{money(card.manualCents)}</p>
              ) : (
                <p className="mt-2 font-display text-4xl">No sourced price yet</p>
              )}
              {card.summary ? <p className="mt-2 text-sm text-muted">{card.summary}</p> : null}
            </header>
            <Link to="/listings/new" search={{ card: card.id }} className="text-sm text-steel">
              List for sale
            </Link>
            {card.catalog ? (
              <p className="text-sm">
                Identified from{" "}
                <a className="text-steel" href={card.catalog.url} target="_blank" rel="noreferrer">
                  {card.catalog.sourceLabel}: {card.catalog.name}
                </a>
                <span className="text-muted"> · {card.catalog.confidence} match</span>
              </p>
            ) : card.identityStatus === "unverified" ? (
              <p className="text-sm text-muted">Unverified ID. Confirm a candidate on the original read.</p>
            ) : null}
            {card.market?.source === "sourced" && card.market.links && card.market.links.length > 0 ? (
              <ul className="flex flex-col gap-1 text-sm">
                {card.market.links.map((link) => (
                  <li key={`${link.url}-${link.cents}`}>
                    <a className="text-steel" href={link.url} target="_blank" rel="noreferrer">
                      Valued from {link.source}: {link.label}
                    </a>
                    <span className="text-muted"> · {money(link.cents)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {card.market?.source === "sourced" ? <p className="text-sm text-muted">{card.market.note}</p> : null}
            <Editor
              key={card.id + card.valueCents}
              card={card}
              busy={busy}
              onSave={(body) => {
                setBusy(true);
                setError(null);
                updateHolding({ data: body })
                  .then(async (res) => {
                    if (!res.ok) setError(res.error);
                    else await reload();
                    setBusy(false);
                  })
                  .catch((e) => {
                    setError(errText(e));
                    setBusy(false);
                  });
              }}
            />
            <div className="flex flex-wrap gap-2">
              <a className="text-sm text-steel" href={ebaySoldUrl(card.query)} target="_blank" rel="noreferrer">
                eBay sold
              </a>
              <a className="text-sm text-steel" href={ebayActiveUrl(card.query)} target="_blank" rel="noreferrer">
                eBay for sale
              </a>
              <a className="text-sm text-steel" href={whatnotUrl(card.query)} target="_blank" rel="noreferrer">
                Whatnot
              </a>
              <Button
                variant="line"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setNote(null);
                  repriceHolding({ data: card.id })
                    .then(async (res) => {
                      if (!res.ok) setError(res.error);
                      else {
                        setNote(
                          res.mode === "sourced"
                            ? "Sourced comps refreshed."
                            : "No sourced price yet. Search links are still on the card.",
                        );
                        await reload();
                      }
                      setBusy(false);
                    })
                    .catch((e) => {
                      setError(errText(e));
                      setBusy(false);
                    });
                }}
              >
                Reprice
              </Button>
            </div>
            {note ? <p className="text-sm text-muted">{note}</p> : null}
            {confirm ? (
              <div className="flex gap-2">
                <Button
                  variant="line"
                  onClick={() => {
                    deleteHolding({ data: card.id })
                      .then((res) => {
                        if (!res.ok) setError(res.error);
                        else void navigate({ to: "/vault" });
                      })
                      .catch((e) => setError(errText(e)));
                  }}
                >
                  Confirm delete
                </Button>
                <Button variant="ghost" onClick={() => setConfirm(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <button type="button" className="self-start text-sm text-faint" onClick={() => setConfirm(true)}>
                Delete this card
              </button>
            )}
          </div>
        </div>
      ) : null}
    </Shell>
  );
}

function Editor({
  card,
  busy,
  onSave,
}: {
  card: Holding;
  busy: boolean;
  onSave: (body: {
    id: string;
    title: string;
    condition: string;
    qty: number;
    purchase: string;
    manual: string;
    notes: string;
    alertAbove: string;
    alertBelow: string;
  }) => void;
}) {
  const [title, setTitle] = useState(card.title);
  const [condition, setCondition] = useState(RAW_CONDITIONS.some((row) => row.id === card.condition) ? card.condition : "raw");
  const [qty, setQty] = useState(String(card.qty));
  const [purchase, setPurchase] = useState(centsToInput(card.purchaseCents));
  const [manual, setManual] = useState(centsToInput(card.manualCents));
  const [notes, setNotes] = useState(card.notes);
  const [alertAbove, setAlertAbove] = useState(centsToInput(card.alertAbove));
  const [alertBelow, setAlertBelow] = useState(centsToInput(card.alertBelow));

  return (
    <form
      className="panel grid gap-3 p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          id: card.id,
          title,
          condition,
          qty: Number(qty) || 1,
          purchase,
          manual,
          notes,
          alertAbove,
          alertBelow,
        });
      }}
    >
      <Field label="Title">
        <input className={controlClass} value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Quantity">
        <input className={controlClass} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
      </Field>
      <Field label="Paid">
        <input className={controlClass} inputMode="decimal" value={purchase} onChange={(e) => setPurchase(e.target.value)} />
      </Field>
      <Field label="Manual value" hint="Your own number. Clear it to use the sourced band.">
        <input className={controlClass} inputMode="decimal" value={manual} onChange={(e) => setManual(e.target.value)} />
      </Field>
        <Field label="Condition" hint="A label on the raw card. It does not change the comp band.">
          <select className={controlClass} value={condition} onChange={(e) => setCondition(e.target.value)}>
            {RAW_CONDITIONS.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
        </Field>
      {card.pro ? (
        <>
          <Field label="Alert above">
            <input className={controlClass} inputMode="decimal" value={alertAbove} onChange={(e) => setAlertAbove(e.target.value)} />
          </Field>
          <Field label="Alert below">
            <input className={controlClass} inputMode="decimal" value={alertBelow} onChange={(e) => setAlertBelow(e.target.value)} />
          </Field>
        </>
      ) : (
        <p className="text-sm text-muted sm:col-span-2">Price alerts are a Pro tool. They watch the sourced price.</p>
      )}
      <label className="sm:col-span-2">
        <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted">Notes</span>
        <textarea
          className="min-h-24 w-full rounded-sm border border-line bg-bg px-3 py-2 text-sm"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <Button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
