import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { HouseAd, Shell, SlabFace } from "@/components/shell";
import { Button, buttonClasses, controlClass, Field } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { addManual, exportVault, listVault } from "@/lib/rawvault/api";
import { errText, money, signedMoney } from "@/lib/rawvault/format";
import { fileToJpeg } from "@/lib/rawvault/image";
import type { VaultList } from "@/lib/rawvault/types";
import { useClientReady } from "@/lib/rawvault/use-ready";
import { downloadShareCard } from "@/components/share-card";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/vault")({
  component: VaultPage,
});

function VaultPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<"" | "sports" | "tcg">("");
  const [sort, setSort] = useState<"new" | "value">("new");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<VaultList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    listVault({ data: { q, category, sort, offset } })
      .then((res) => {
        if (!cancel) setData(res);
      })
      .catch((e) => {
        if (!cancel) setError(errText(e));
      });
    return () => {
      cancel = true;
    };
  }, [user?.id, q, category, sort, offset]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the vault…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  return (
    <Shell>
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker">Collection</p>
            <h1 className="font-display text-5xl tabular-nums">{data ? money(data.totals.valueCents) : "—"}</h1>
            {data?.totals.plCents != null ? (
              <p className={cn("mt-1 text-sm", data.totals.plCents >= 0 ? "text-up" : "text-down")}>
                {signedMoney(data.totals.plCents)} vs cost
              </p>
            ) : (
              <p className="mt-1 text-sm text-muted">Log what you paid to see P/L.</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/packs/new" className={buttonClasses("primary")}>
              Build a pack
            </Link>
            <Button
              variant="line"
              onClick={() => {
                if (!data) return;
                void downloadShareCard({
                  valueCents: data.totals.valueCents,
                  cards: data.totals.cards,
                  plCents: data.totals.plCents,
                  lines: data.cards.map((c) => c.title),
                });
              }}
            >
              Share card
            </Button>
            {data?.plan.pro ? (
              <Button
                variant="line"
                onClick={() => {
                  exportVault()
                    .then((res) => {
                      if (!res.ok) {
                        setError(res.error);
                        return;
                      }
                      const blob = new Blob([res.csv], { type: "text/csv" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "rawvault.csv";
                      a.click();
                      URL.revokeObjectURL(url);
                    })
                    .catch((e) => setError(errText(e)));
                }}
              >
                Export
              </Button>
            ) : null}
          </div>
        </header>
        {data && !data.plan.pro ? <HouseAd /> : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className={controlClass}
            placeholder="Search the vault"
            value={q}
            onChange={(e) => {
              setOffset(0);
              setQ(e.target.value);
            }}
          />
          <div className="flex gap-2">
            {(
              [
                ["", "All"],
                ["sports", "Sports"],
                ["tcg", "TCG"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id || "all"}
                type="button"
                className={cn(
                  "h-11 rounded-sm px-3 text-sm",
                  category === id ? "bg-steel text-ink" : "border border-line text-muted",
                )}
                onClick={() => {
                  setOffset(0);
                  setCategory(id);
                }}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className="h-11 rounded-sm border border-line px-3 text-sm text-muted"
              onClick={() => {
                setOffset(0);
                setSort(sort === "new" ? "value" : "new");
              }}
            >
              {sort === "new" ? "Newest" : "Value"}
            </button>
          </div>
        </div>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        {data && data.cards.length === 0 ? (
          <p className="text-sm text-muted">Nothing in the vault. Scan a card or log one you already own.</p>
        ) : null}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {data?.cards.map((card) => {
            const locked = card.lock;
            const className = cn(
              "panel relative block min-w-0 overflow-hidden p-2",
              locked && "opacity-60 grayscale",
            );
            const body = (
              <>
                <div className="relative overflow-hidden rounded-sm bg-bg">
                  {card.image ? (
                    <img src={card.image} alt="" className="card-photo aspect-[3/4] w-full object-contain" />
                  ) : (
                    <SlabFace
                      compact
                      year={card.year}
                      setName={card.setName}
                      player={card.player || card.title}
                      cardNumber={card.cardNumber}
                      parallel=""
                    />
                  )}
                  {locked ? (
                    <span className="absolute inset-x-2 bottom-2 rounded-sm bg-black/75 px-2 py-1 text-center text-[11px] font-medium text-white">
                      {locked.label}
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 line-clamp-2 text-sm">{card.title}</p>
                <p className="mt-1 text-sm tabular-nums">{money(card.valueCents)}</p>
                {card.plCents != null ? (
                  <p className={cn("text-xs tabular-nums", card.plCents >= 0 ? "text-up" : "text-down")}>
                    {signedMoney(card.plCents)}
                  </p>
                ) : null}
              </>
            );
            if (locked?.reason === "pack") {
              return (
                <li key={card.id}>
                  <Link to="/packs/$id" params={{ id: locked.refId }} className={className}>
                    {body}
                  </Link>
                </li>
              );
            }
            if (locked?.reason === "shipment") {
              return (
                <li key={card.id}>
                  <Link to="/orders/$id" params={{ id: locked.refId }} className={className}>
                    {body}
                  </Link>
                </li>
              );
            }
            if (locked) {
              return (
                <li key={card.id}>
                  <Link to="/listings/$id" params={{ id: locked.refId }} className={className}>
                    {body}
                  </Link>
                </li>
              );
            }
            return (
              <li key={card.id}>
                <Link to="/holding/$id" params={{ id: card.id }} className={className}>
                  {body}
                </Link>
              </li>
            );
          })}
        </ul>
        {data && offset + data.cards.length < data.total ? (
          <Button
            variant="line"
            onClick={() => setOffset(offset + 24)}
          >
            More
          </Button>
        ) : null}
        <section className="panel p-4">
          <button type="button" className="font-display text-2xl" onClick={() => setLogging((v) => !v)}>
            {logging ? "Close log" : "Log a card you already own"}
          </button>
          {logging ? (
            <LogForm
              onDone={() => {
                setLogging(false);
                setOffset(0);
                setQ((v) => v);
                listVault({ data: { q, category, sort, offset: 0 } })
                  .then(setData)
                  .catch((e) => setError(errText(e)));
              }}
            />
          ) : (
            <p className="mt-2 text-sm text-muted">No scan credit. If it is in the desk book, the band fills in.</p>
          )}
        </section>
      </div>
    </Shell>
  );
}

function LogForm({ onDone }: { onDone: () => void }) {
  const [player, setPlayer] = useState("");
  const [setName, setSetName] = useState("");
  const [year, setYear] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [parallel, setParallel] = useState("");
  const [category, setCategory] = useState("sports");
  const [purchase, setPurchase] = useState("");
  const [manual, setManual] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="mt-4 grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        addManual({
          data: { player, setName, year, cardNumber, parallel, category, sport: "", purchase, manual, image },
        })
          .then((res) => {
            if (!res.ok) {
              setError(res.error);
              setBusy(false);
              return;
            }
            onDone();
          })
          .catch((err) => {
            setError(errText(err));
            setBusy(false);
          });
      }}
    >
      <Field label="Player / character">
        <input className={controlClass} value={player} onChange={(e) => setPlayer(e.target.value)} />
      </Field>
      <Field label="Set">
        <input className={controlClass} value={setName} onChange={(e) => setSetName(e.target.value)} />
      </Field>
      <Field label="Year">
        <input className={controlClass} value={year} onChange={(e) => setYear(e.target.value)} />
      </Field>
      <Field label="Number">
        <input className={controlClass} value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} />
      </Field>
      <Field label="Parallel">
        <input className={controlClass} value={parallel} onChange={(e) => setParallel(e.target.value)} />
      </Field>
      <Field label="Category">
        <select className={controlClass} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="sports">Sports</option>
          <option value="tcg">TCG</option>
        </select>
      </Field>
      <Field label="Paid">
        <input className={controlClass} inputMode="decimal" value={purchase} onChange={(e) => setPurchase(e.target.value)} />
      </Field>
      <Field label="Manual value">
        <input className={controlClass} inputMode="decimal" value={manual} onChange={(e) => setManual(e.target.value)} />
      </Field>
      <label className="text-sm text-muted sm:col-span-2">
        Photo
        <input
          type="file"
          accept="image/*"
          className="mt-1 block w-full text-sm"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            fileToJpeg(file)
              .then(setImage)
              .catch((err) => setError(errText(err)));
          }}
        />
      </label>
      {error ? <p className="text-sm text-down sm:col-span-2">{error}</p> : null}
      <Button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Add to vault"}
      </Button>
    </form>
  );
}
