import { Button } from "@/components/ui/button";
import { money } from "@/lib/rawvault/format";
import { alternateMatches, parallelsFor } from "@/lib/rawvault/scan-categories";
import type { CatalogMatch, ScanView } from "@/lib/rawvault/types";
import { sourcedRawCents } from "@/lib/rawvault/value-math";
import { cn } from "@/lib/utils";
import { useState } from "react";

function cardLabel(scan: ScanView): string {
  return scan.catalog?.name || scan.player || scan.title || "Unread card";
}

export function ResultSheet({
  scan,
  category,
  busy,
  error,
  onClose,
  onVault,
  onSkip,
  onRescan,
  onPick,
  onParallel,
}: {
  scan: ScanView;
  category: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onVault: () => void;
  onSkip: () => void;
  onRescan: () => void;
  onPick: (candidate: CatalogMatch) => void;
  onParallel: (parallel: string) => void;
}) {
  const [showGuess, setShowGuess] = useState(false);
  const cents = sourcedRawCents(scan.market);
  const name = cardLabel(scan);
  const setName = scan.catalog?.setName || scan.setName;
  const year = scan.catalog?.year || scan.year;
  const number = scan.catalog?.number || scan.cardNumber;
  const image = scan.catalog?.image || scan.frontImage;
  const alts = alternateMatches(scan.catalog, scan.candidates);
  const parallels = parallelsFor(category, scan.parallel);
  const links = scan.market?.source === "sourced" ? (scan.market.links ?? []) : [];

  return (
    <div className="absolute inset-0 z-30 flex flex-col justify-end bg-bg/70" role="dialog" aria-modal="true" aria-label={name}>
      <button type="button" className="min-h-0 flex-1" aria-label="Close result" onClick={onClose} />
      <div className="max-h-[86%] overflow-y-auto rounded-t-xl border border-line bg-elevated px-4 pt-4 pb-6">
        <div className="flex gap-3">
          {image ? (
            <img src={image} alt="" className="h-28 w-20 shrink-0 rounded-sm bg-bg object-contain" />
          ) : (
            <div className="h-28 w-20 shrink-0 rounded-sm bg-subtle" />
          )}
          <div className="min-w-0">
            <p className="kicker">{scan.catalog ? scan.catalog.sourceLabel : "Closest read"}</p>
            <h2 className="mt-1 font-display text-3xl leading-none">{name}</h2>
            <p className="mt-2 text-sm text-muted">
              {[year, setName, number ? `#${number}` : "", scan.parallel || "Base"].filter(Boolean).join(" · ")}
            </p>
            <p className="mt-2 font-display text-4xl leading-none tabular-nums">
              {cents != null ? money(cents) : "No sourced price"}
            </p>
          </div>
        </div>
        {scan.slab ? (
          <p className="mt-3 text-sm text-muted">This looks like a graded slab. RawVault prices raw cards only.</p>
        ) : null}
        {links.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-1">
            {links.slice(0, 4).map((link) => (
              <li key={`${link.url}-${link.cents}`} className="flex items-baseline justify-between gap-3 text-sm">
                <a className="min-w-0 truncate text-steel" href={link.url} target="_blank" rel="noreferrer">
                  {link.source}: {link.label}
                </a>
                <span className="shrink-0 tabular-nums">{money(link.cents)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">Nothing with a source URL priced this card.</p>
        )}
        {scan.catalog ? (
          <a className="mt-2 inline-block text-sm text-steel" href={scan.catalog.url} target="_blank" rel="noreferrer">
            {scan.catalog.sourceLabel}
          </a>
        ) : null}
        <div className="mt-4">
          <p className="text-xs tracking-widest text-faint uppercase">Parallel</p>
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {parallels.map((parallel) => {
              const on = parallel.toLowerCase() === (scan.parallel || "Base").toLowerCase();
              return (
                <button
                  key={parallel}
                  type="button"
                  disabled={busy}
                  onClick={() => onParallel(parallel === "Base" ? "" : parallel)}
                  className={cn(
                    "h-11 shrink-0 rounded-sm px-3 text-sm",
                    on ? "bg-steel text-ink" : "border border-line text-muted",
                  )}
                >
                  {parallel}
                </button>
              );
            })}
          </div>
        </div>
        {alts.length > 0 ? (
          <div className="mt-4">
            <p className="text-xs tracking-widest text-faint uppercase">If this is wrong</p>
            <ul className="mt-2 flex flex-col gap-2">
              {alts.map((candidate) => (
                <li key={`${candidate.source}-${candidate.id}`}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPick(candidate)}
                    className="flex w-full items-center gap-3 rounded-sm border border-line px-2 py-2 text-left"
                  >
                    {candidate.image ? (
                      <img src={candidate.image} alt="" className="h-12 w-8 object-contain" />
                    ) : (
                      <span className="h-12 w-8 bg-subtle" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{candidate.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {[candidate.setName, candidate.number ? `#${candidate.number}` : "", candidate.sourceLabel]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {scan.aiEstimate ? (
          <div className="mt-3">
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
        {error ? <p className="mt-3 text-sm text-down">{error}</p> : null}
        <div className="mt-4 flex flex-col gap-2">
          <Button full disabled={busy || scan.inVault} onClick={onVault}>
            {scan.inVault ? "In vault" : "Add to Vault"}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="line" disabled={busy} onClick={onSkip}>
              Skip
            </Button>
            <Button variant="line" disabled={busy} onClick={onRescan}>
              Rescan
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
