import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { PriceChart } from "@/components/price-chart";
import { CardPhoto, SlabFace } from "@/components/shell";
import { Button, buttonClasses, controlClass, Field } from "@/components/ui/button";
import { ebayActiveUrl, ebayListUrl, ebaySoldUrl, whatnotUrl } from "@/lib/rawvault/affiliates";
import { MARKET_DISCLAIMER, money, pct } from "@/lib/rawvault/format";
import type { ScanView } from "@/lib/rawvault/types";

export function ResultView({
  scan,
  sample = false,
  onSave,
  saving,
  saveError,
  saved,
}: {
  scan: ScanView;
  sample?: boolean;
  onSave?: (purchase: string) => void;
  saving?: boolean;
  saveError?: string | null;
  saved?: boolean;
}) {
  const [purchase, setPurchase] = useState("");
  const [copied, setCopied] = useState(false);
  const market = scan.market;
  const value = market?.ladder.raw ?? null;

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
            Example from the desk book. Not a scan of your card. The number is a stored band. eBay and Whatnot are the live check.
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
            {scan.confidence != null ? ` · ${pct(scan.confidence)} match` : ""}
          </p>
        </header>

        <section className="panel p-4">
          <p className="kicker">
            {market?.source === "book" ? "Desk value" : market?.source === "model" ? "Estimated value" : "Value"}
          </p>
          <p className="mt-2 font-display text-5xl leading-none tabular-nums">{money(value)}</p>
          {market && (market.low != null || market.avg != null || market.high != null) ? (
            <dl className="mt-4 grid grid-cols-3 gap-2">
              <Tape label="Low" value={market.low} />
              <Tape label="Avg" value={market.avg} />
              <Tape label="High" value={market.high} />
            </dl>
          ) : null}
          <p className="mt-3 text-xs text-faint">{MARKET_DISCLAIMER}</p>
          {market?.note ? <p className="mt-2 text-sm text-muted">{market.note}</p> : null}
          {!market ? <p className="mt-3 text-sm text-muted">No value yet. Save it and set one, or check the live links.</p> : null}
          {scan.summary ? <p className="mt-3 text-sm">{scan.summary}</p> : null}
          {market && market.history.length > 1 ? (
            <div className="mt-4">
              <p className="mb-2 text-xs text-faint">Stored path</p>
              <PriceChart data={market.history} />
            </div>
          ) : null}
        </section>

        <section className="panel flex flex-col gap-3 p-4">
          <h2 className="font-display text-2xl">Check the tape</h2>
          <p className="text-sm text-muted">Same search on the live markets. RawVault does not pull their sold list.</p>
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
                <p className="text-sm text-muted">Saved. The value is on the book.</p>
                <Link to="/packs/new" className="text-sm text-steel">
                  Seal it into a pack
                </Link>
              </div>
            ) : (
              <form
                className="flex flex-col gap-3 sm:flex-row sm:items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSave(purchase);
                }}
              >
                <Field label="What you paid (optional)">
                  <input
                    className={controlClass}
                    inputMode="decimal"
                    value={purchase}
                    onChange={(e) => setPurchase(e.target.value)}
                    placeholder="0.00"
                  />
                </Field>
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
