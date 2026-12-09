import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { PriceChart } from "@/components/price-chart";
import { CardPhoto, SlabFace } from "@/components/shell";
import { Button, buttonClasses, controlClass, Field } from "@/components/ui/button";
import { ebayActiveUrl, ebayListUrl, ebaySoldUrl, whatnotUrl } from "@/lib/rawvault/affiliates";
import { money } from "@/lib/rawvault/format";
import type { CatalogMatch, ScanView } from "@/lib/rawvault/types";
import { RAW_CONDITIONS } from "@/lib/rawvault/value-math";

const CONFIDENCE_LABEL = { high: "High match", medium: "Medium match", low: "Low match" } as const;

export function ResultView({
  scan,
  sample = false,
  onSave,
  saving,
  saveError,
  saved,
  onConfirm,
  confirming,
}: {
  scan: ScanView;
  sample?: boolean;
  onSave?: (purchase: string, condition: string) => void;
  saving?: boolean;
  saveError?: string | null;
  saved?: boolean;
  onConfirm?: (candidate: CatalogMatch) => void;
  confirming?: boolean;
}) {
  const [purchase, setPurchase] = useState("");
  const [condition, setCondition] = useState("raw");
  const [copied, setCopied] = useState(false);
  const [showGuess, setShowGuess] = useState(false);
  const market = scan.market;
  const sourced = !sample && market?.source === "sourced" && (market.compCount ?? 0) > 0;
  const example = sample && market?.source === "book";
  const value = sourced ? (market?.avg ?? market?.ladder.raw ?? null) : example ? (market?.ladder.raw ?? null) : null;

  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
      <CardPhoto
        src={scan.frontImage}
        alt={scan.title}
        face={
          <SlabFace
            year={scan.year}
            setName={scan.setName}
            player={scan.player}
            cardNumber={scan.cardNumber}
            parallel={scan.parallel}
            caption={sample ? "Example" : "No photo"}
          />
        }
      />
      <div className="flex flex-col gap-4">
        {sample ? (
          <p className="text-sm text-muted">
            Example from the desk book. Not a scan of your card, and not a sourced price. eBay and Whatnot are the live check.
          </p>
        ) : null}
        {scan.slab ? (
          <p className="border border-line bg-subtle px-3 py-2 text-sm">
            RawVault is for raw cards. This photo looks like a graded slab, so it is not priced.
          </p>
        ) : null}
        <header>
          <p className="kicker">
            {[scan.category, scan.sport, scan.rookie ? "Rookie" : ""].filter(Boolean).join(" · ") || "Card"}
          </p>
          <h1 className="mt-2 font-display text-4xl leading-tight">{scan.title}</h1>
          <p className="mt-2 text-sm text-muted">
            {scan.parallel || "Parallel not called"}
            {scan.variant ? ` · ${scan.variant}` : ""}
          </p>
        </header>

        {scan.catalog ? (
          <section className="panel flex gap-3 p-4">
            {scan.catalog.image ? (
              <img src={scan.catalog.image} alt="" className="h-24 w-16 shrink-0 object-contain" />
            ) : null}
            <div className="min-w-0">
              <p className="kicker">Identified from</p>
              <p className="mt-1 font-medium">{scan.catalog.name}</p>
              <p className="text-sm text-muted">
                {[scan.catalog.setName, scan.catalog.number ? `#${scan.catalog.number}` : ""].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-1 text-xs tracking-wide text-steel uppercase">{CONFIDENCE_LABEL[scan.catalog.confidence]}</p>
              <a className="mt-2 inline-block text-sm text-steel" href={scan.catalog.url} target="_blank" rel="noreferrer">
                {scan.catalog.sourceLabel}
              </a>
            </div>
          </section>
        ) : scan.identityStatus === "unverified" ? (
          <section className="panel flex flex-col gap-3 p-4">
            <h2 className="font-display text-2xl">Unverified ID</h2>
            <p className="text-sm text-muted">
              No catalog entry was strong enough to treat as fact. Pick a candidate if one of these is the card.
            </p>
            {scan.candidates.length === 0 ? <p className="text-sm text-muted">No candidates came back.</p> : null}
            <ul className="flex flex-col gap-2">
              {scan.candidates.map((candidate) => (
                <li key={`${candidate.source}-${candidate.id}`} className="flex flex-wrap items-center justify-between gap-2 border border-line px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{candidate.name}</p>
                    <p className="text-xs text-muted">
                      {candidate.sourceLabel} · {CONFIDENCE_LABEL[candidate.confidence]}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <a className="text-sm text-steel" href={candidate.url} target="_blank" rel="noreferrer">
                      Open
                    </a>
                    {onConfirm ? (
                      <Button variant="line" disabled={confirming} onClick={() => onConfirm(candidate)}>
                        Use this match
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            {scan.providerNotes.length ? <p className="text-xs text-faint">{scan.providerNotes.join(" ")}</p> : null}
          </section>
        ) : null}

        <section className="panel p-4">
          <p className="kicker">{sourced ? "Raw value" : example ? "Example band" : "Value"}</p>
          {value != null ? (
            <p className="mt-2 font-display text-5xl leading-none tabular-nums">{money(value)}</p>
          ) : (
            <p className="mt-2 font-display text-4xl leading-none">No sourced price yet</p>
          )}
          {sourced && market ? (
            <>
              <dl className="mt-4 grid grid-cols-3 gap-2">
                <Tape label="Low" value={market.low} />
                <Tape label="Avg" value={market.avg} />
                <Tape label="High" value={market.high} />
              </dl>
              <p className="mt-3 text-xs text-faint">
                {market.compCount} raw comp{market.compCount === 1 ? "" : "s"}
                {market.fetchedAt ? ` · fetched ${market.fetchedAt.slice(0, 10)}` : ""}. Ungraded only.
              </p>
            </>
          ) : null}
          {market?.note && (sourced || example) ? <p className="mt-2 text-sm text-muted">{market.note}</p> : null}
          {!sourced && !example ? (
            <p className="mt-3 text-sm text-muted">Nothing with a source URL priced this card. Search links are below.</p>
          ) : null}
          {scan.summary ? <p className="mt-3 text-sm">{scan.summary}</p> : null}
          {example && market && market.history.length > 1 ? (
            <div className="mt-4">
              <p className="mb-2 text-xs text-faint">Stored path</p>
              <PriceChart data={market.history} />
            </div>
          ) : null}
          {scan.aiEstimate ? (
            <div className="mt-4">
              <button type="button" className="text-xs text-faint underline" onClick={() => setShowGuess((open) => !open)}>
                {showGuess ? "Hide AI estimate (unsourced)" : "AI estimate (unsourced)"}
              </button>
              {showGuess ? (
                <p className="mt-2 text-sm text-muted">
                  {money(scan.aiEstimate.cents)}. {scan.aiEstimate.note} This is not the value.
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        {sourced && market?.links && market.links.length > 0 ? (
          <section className="panel flex flex-col gap-2 p-4">
            <h2 className="font-display text-2xl">Valued from</h2>
            <ul className="flex flex-col gap-2">
              {market.links.map((link) => (
                <li key={`${link.url}-${link.cents}`} className="flex items-baseline justify-between gap-3 text-sm">
                  <a className="min-w-0 truncate text-steel" href={link.url} target="_blank" rel="noreferrer">
                    {link.source}: {link.label}
                  </a>
                  <span className="shrink-0 tabular-nums">{money(link.cents)}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-faint">Last {market.links.length} kept listings and price points.</p>
          </section>
        ) : null}

        <section className="panel flex flex-col gap-3 p-4">
          <h2 className="font-display text-2xl">Check the tape</h2>
          <p className="text-sm text-muted">Search links for the same raw card. Sold pages are a manual check. RawVault does not scrape them.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <a className={buttonClasses("primary", true)} href={ebaySoldUrl(scan.query)} target="_blank" rel="noreferrer">
              eBay sold
            </a>
            <a className={buttonClasses("line", true)} href={ebayActiveUrl(scan.query)} target="_blank" rel="noreferrer">
              eBay for sale
            </a>
            <a className={buttonClasses("line", true)} href={whatnotUrl(scan.query)} target="_blank" rel="noreferrer">
              Whatnot
            </a>
            <a className={buttonClasses("line", true)} href={ebayListUrl()} target="_blank" rel="noreferrer">
              List on eBay
            </a>
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              void navigator.clipboard.writeText(scan.query).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? "Copied" : "Copy search"}
          </Button>
        </section>

        <section className="panel flex flex-col gap-3 p-4">
          <h2 className="font-display text-2xl">Vault</h2>
          {!sample && onSave ? (
            saved ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-muted">Saved. Sources stay on the card.</p>
                <Link to="/packs/new" className="text-sm text-steel">
                  Seal it into a pack
                </Link>
              </div>
            ) : (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSave(purchase, condition);
                }}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Field label="What you paid (optional)">
                    <input
                      className={controlClass}
                      inputMode="decimal"
                      value={purchase}
                      onChange={(e) => setPurchase(e.target.value)}
                      placeholder="0.00"
                    />
                  </Field>
                  <Field label="Raw condition" hint="A label only. It does not change the comp band.">
                    <select className={controlClass} value={condition} onChange={(e) => setCondition(e.target.value)}>
                      {RAW_CONDITIONS.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save to vault"}
                </Button>
              </form>
            )
          ) : (
            <p className="text-sm text-muted">Sign in and scan your own card to put it on the book.</p>
          )}
          {saveError ? <p className="text-sm text-down">{saveError}</p> : null}
        </section>
      </div>
    </div>
  );
}

function Tape({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="rounded-md bg-bg px-3 py-2">
      <dt className="text-xs text-faint">{label}</dt>
      <dd className="mt-1 font-display text-xl tabular-nums">{money(value)}</dd>
    </div>
  );
}
