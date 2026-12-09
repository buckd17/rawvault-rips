import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Shell, SlabFace } from "@/components/shell";
import { Button, controlClass, Field } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { dollarsToCents, errText, money } from "@/lib/rawvault/format";
import { packValueCheck } from "@/lib/rawvault/deal-math";
import { createPack, getSealSheet, type SealCard, type SealSheet, type Tier } from "@/lib/rawvault/packs";
import { useClientReady } from "@/lib/rawvault/use-ready";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/packs/new")({
  component: SealPage,
});

function SealPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<SealSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [tiers, setTiers] = useState<Record<string, Tier>>({});
  const [windowId, setWindowId] = useState<string>("");
  const [title, setTitle] = useState("");
  const [blurb, setBlurb] = useState("");
  const [price, setPrice] = useState("");
  const [makerName, setMakerName] = useState("");
  const [shipFrom, setShipFrom] = useState("");
  const [shipNote, setShipNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [listed, setListed] = useState<Record<string, string>>({});
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    getSealSheet()
      .then((res) => {
        if (cancel) return;
        setSheet(res);
      })
      .catch((e) => {
        if (!cancel) setError(errText(e));
      });
    return () => {
      cancel = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!sheet || seeded) return;
    setMakerName(sheet.makerName);
    setShipFrom(sheet.shipFrom);
    setSeeded(true);
  }, [sheet, seeded]);

  const selected = useMemo(() => new Set(picked), [picked]);
  const sourced = useMemo(() => {
    if (!sheet) return 0;
    return picked.reduce((sum, id) => {
      const typed = listed[id];
      if (typed != null && typed.trim() !== "") return sum + (dollarsToCents(typed) ?? 0);
      const card = sheet.cards.find((item) => item.id === id);
      return sum + (card?.sourcedCents ?? 0);
    }, 0);
  }, [sheet, picked, listed]);
  const priceCents = dollarsToCents(price) ?? 0;
  const valueCheck = packValueCheck(sourced, priceCents);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening your scans…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  function toggle(id: string) {
    setPicked((current) => {
      if (current.includes(id)) {
        if (windowId === id) setWindowId("");
        return current.filter((item) => item !== id);
      }
      if (current.length >= 7) return current;
      return [...current, id];
    });
  }

  async function seal() {
    if (!sheet) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createPack({
        data: {
          title,
          blurb,
          price,
          makerName,
          shipFrom,
          shipNote,
          payNote: "Paid with Stripe in RawVault.",
          cards: picked.map((id) => ({
            vaultCardId: id,
            tier: tiers[id] ?? "base",
            listed: (() => {
              const typed = listed[id];
              if (typed != null && typed.trim() !== "") return typed;
              const card = sheet.cards.find((item) => item.id === id);
              return card ? (card.sourcedCents / 100).toFixed(2) : "";
            })(),
          })),
        },
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      void navigate({ to: "/packs/$id", params: { id: res.id } });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const capped = sheet != null && sheet.openCount >= sheet.openCap;

  return (
    <Shell>
      <div className="flex flex-col gap-6">
        <header className="max-w-xl">
          <Link to="/packs" className="text-sm text-muted">
            Packs
          </Link>
          <h1 className="mt-2 font-display text-5xl">Build a pack.</h1>
          <p className="mt-2 text-sm text-muted">
            Pick 3 to 7 cards from your vault. Buyers see the name, the price, the count, and a guaranteed minimum of 40% of the price. The cards stay hidden until the rip.
          </p>
        </header>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {!sheet ? <p className="text-sm text-muted">Opening your scans…</p> : null}
        {sheet && sheet.cards.length === 0 ? (
          <div className="panel flex flex-col gap-3 p-4">
            <p className="font-display text-3xl">Scan the cards first.</p>
            <p className="text-sm text-muted">
              A pack is a stack of reads already in your vault. Logged-by-hand cards stay out, so a buyer knows the checklist was photographed.
            </p>
            <Link to="/scan" className="text-sm text-steel">
              Scan a card
            </Link>
          </div>
        ) : null}
        {sheet && sheet.cards.length > 0 ? (
          <>
            <p className="text-sm text-muted tabular-nums">
              {sheet.openCount} of {sheet.openCap} open packs on the floor
              {sheet.pro ? "" : " · Pro holds 40"}
            </p>
            {capped ? (
              <p className="text-sm text-down">
                The floor is full. Pull a pack, or{" "}
                <Link to="/pricing" className="text-steel">
                  move to Pro
                </Link>
                .
              </p>
            ) : null}
            <ul className="flex flex-col gap-2">
              {sheet.cards.map((card) => (
                <CardRow
                  key={card.id}
                  card={card}
                  on={selected.has(card.id)}
                  tier={tiers[card.id] ?? "base"}
                  windowed={windowId === card.id}
                  onToggle={() => toggle(card.id)}
                  onTier={(tier) => setTiers((current) => ({ ...current, [card.id]: tier }))}
                  onWindow={() => setWindowId(card.id)}
                  listed={listed[card.id] ?? ""}
                  onListed={(value) => setListed((current) => ({ ...current, [card.id]: value }))}
                />
              ))}
            </ul>
            <p className="text-sm text-muted tabular-nums">
              {picked.length} selected · listed values {money(sourced)}. A pack holds 3 to 7 cards. The pack price is yours as long as those values are at least 40%.
            </p>
            <p className={valueCheck.ok || priceCents < 100 ? "text-sm text-muted" : "text-sm text-down"}>
              Listed values {money(sourced)} are {priceCents > 0 ? `${valueCheck.percent}%` : "—"} of your price; you need at least 40%
              {priceCents > 0 ? ` (${money(valueCheck.floorCents)})` : ""}. Buyers are guaranteed {money(sourced)}.
            </p>
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void seal();
              }}
            >
              <Field label="Pack name">
                <input className={controlClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Monday wax" />
              </Field>
              <Field label="Note" hint="Optional. No checklist — that stays sealed.">
                <textarea
                  className={cn(controlClass, "h-24 py-2")}
                  value={blurb}
                  onChange={(e) => setBlurb(e.target.value)}
                  placeholder="Four cards. One of them is the reason."
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Price">
                  <input
                    className={controlClass}
                    inputMode="decimal"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="25"
                  />
                </Field>
                <Field label="Name on the pack" hint="Shown to buyers. Not your email.">
                  <input className={controlClass} value={makerName} onChange={(e) => setMakerName(e.target.value)} placeholder="Manor Breaks" />
                </Field>
                <Field label="You ship from" hint="City and state only. No street address.">
                  <input className={controlClass} value={shipFrom} onChange={(e) => setShipFrom(e.target.value)} placeholder="Birdsboro, PA" />
                </Field>
                <Field label="How you ship" hint="You buy the label. RawVault does not.">
                  <input
                    className={controlClass}
                    value={shipNote}
                    onChange={(e) => setShipNote(e.target.value)}
                    placeholder="USPS Ground, ships in 2 days, included"
                  />
                </Field>
              </div>
              <Button type="submit" disabled={busy || capped || picked.length < 3 || picked.length > 7 || (priceCents >= 100 && !valueCheck.ok)}>
                {busy ? "Building…" : "Put it up for sale"}
              </Button>
            </form>
          </>
        ) : null}
      </div>
    </Shell>
  );
}

function CardRow({
  card,
  on,
  tier,
  windowed,
  onToggle,
  onTier,
  onWindow,
  listed,
  onListed,
}: {
  card: SealCard;
  on: boolean;
  tier: Tier;
  windowed: boolean;
  onToggle: () => void;
  onTier: (tier: Tier) => void;
  onWindow: () => void;
  listed: string;
  onListed: (value: string) => void;
}) {
  return (
    <li className={cn("panel grid gap-3 p-3 sm:grid-cols-[4.5rem_minmax(0,1fr)]", on && "bg-subtle")}>
      <button type="button" onClick={onToggle} className="text-left" aria-pressed={on}>
        {card.image ? (
          <img src={card.image} alt="" className="card-photo aspect-[3/4] w-full rounded-md object-contain" />
        ) : (
          <SlabFace
            compact
            year={card.year}
            setName={card.setName}
            player={card.player || card.title}
            cardNumber={card.cardNumber}
            parallel={card.parallel}
          />
        )}
      </button>
      <div className="flex min-w-0 flex-col gap-2">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1 size-4" checked={on} onChange={onToggle} />
          <span className="min-w-0">
            <span className="block truncate text-sm">{card.title}</span>
            <span className="block text-xs tabular-nums text-faint">
              {card.topCents > 0 ? `Top sold raw ${money(card.topCents)}` : "Needs verified price to pack"}
            </span>
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="h-11 rounded-sm border border-line bg-bg px-2 text-sm"
            value={tier}
            disabled={!on}
            onChange={(e) => onTier(e.target.value as Tier)}
            aria-label="Tier"
          >
            <option value="base">Base</option>
            <option value="insert">Insert</option>
            <option value="chase">Chase</option>
          </select>
          <label className={cn("flex h-11 items-center gap-2 text-sm", !on && "opacity-40")}>
            <input
              type="radio"
              name="window"
              checked={windowed}
              disabled={!on}
              onChange={onWindow}
            />
            Window card
          </label>
          {on ? (
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted">Listed value</span>
              <input
                className="h-11 w-24 rounded-sm border border-line bg-bg px-2"
                inputMode="decimal"
                value={listed}
                placeholder={(card.sourcedCents / 100).toFixed(2)}
                onChange={(e) => onListed(e.target.value)}
              />
            </label>
          ) : null}
        </div>
      </div>
    </li>
  );
}
