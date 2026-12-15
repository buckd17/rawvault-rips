import { Button } from "@/components/ui/button";
import { money } from "@/lib/rawvault/format";
import { SCAN_LANGUAGES, type ScanLanguageId } from "@/lib/rawvault/scan-categories";
import type { ScanView } from "@/lib/rawvault/types";
import { sourcedRawCents } from "@/lib/rawvault/value-math";
import { cn } from "@/lib/utils";
function cardLabel(scan: ScanView): string {
  return scan.catalog?.name || scan.player || scan.title || "Unread card";
}

export type ScanSlot = {
  key: string;
  image: string;
  status: "queued" | "scanning" | "ready" | "failed" | "skipped";
  error: string | null;
  scan: ScanView | null;
  selected: boolean;
};

export function MultiReview({
  slots,
  language,
  busy,
  onLanguage,
  onToggle,
  onOpen,
  onSkip,
  onAdd,
  onRematch,
  onBack,
}: {
  slots: ScanSlot[];
  language: ScanLanguageId;
  busy: boolean;
  onLanguage: (language: ScanLanguageId) => void;
  onToggle: (key: string) => void;
  onOpen: (key: string) => void;
  onSkip: (key: string) => void;
  onAdd: () => void;
  onRematch: () => void;
  onBack: () => void;
}) {
  const selected = slots.filter((slot) => slot.selected && slot.scan && slot.status === "ready");
  const sourced = selected.reduce((sum, slot) => sum + (sourcedRawCents(slot.scan?.market) ?? 0), 0);
  const priced = selected.filter((slot) => sourcedRawCents(slot.scan?.market) != null).length;

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-bg">
      <div className="scan-stage flex items-center justify-between gap-3 px-4 pt-3">
        <button type="button" className="h-11 text-sm text-muted" onClick={onBack}>
          Camera
        </button>
        <h2 className="font-display text-2xl">Page</h2>
        <p className="text-sm tabular-nums text-muted">{selected.length} selected</p>
      </div>
      <div className="flex gap-2 overflow-x-auto px-4 py-2">
        {SCAN_LANGUAGES.map((row) => (
          <button
            key={row.id}
            type="button"
            onClick={() => onLanguage(row.id)}
            className={cn(
              "h-11 shrink-0 rounded-sm px-3 text-sm",
              language === row.id ? "bg-steel text-ink" : "border border-line text-muted",
            )}
          >
            {row.label}
          </button>
        ))}
        <Button variant="line" disabled={busy} onClick={onRematch}>
          Match again
        </Button>
      </div>
      <p className="px-4 text-xs text-faint">Match again uses another scan for each card still on the page.</p>
      <ul className="grid flex-1 grid-cols-3 gap-2 overflow-y-auto px-4 py-3">
        {slots.map((slot) => {
          const cents = sourcedRawCents(slot.scan?.market);
          const name = slot.scan ? cardLabel(slot.scan) : slot.status === "scanning" ? "Scanning…" : "Card";
          return (
            <li key={slot.key} className="flex flex-col gap-1 rounded-sm border border-line p-1">
              <button type="button" className="text-left" onClick={() => onOpen(slot.key)}>
                <img src={slot.image} alt="" className="aspect-[3/4] w-full rounded-sm bg-subtle object-contain" />
                <span className="mt-1 block truncate text-xs font-medium">{name}</span>
                <span className="block truncate text-xs text-muted">
                  {slot.status === "failed" ? slot.error || "Unreadable" : cents != null ? money(cents) : slot.status === "ready" ? "No sourced price" : slot.status}
                </span>
              </button>
              <div className="flex items-center justify-between gap-1 px-1 pb-1">
                <label className="flex h-11 items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={slot.selected}
                    disabled={!slot.scan || slot.status !== "ready"}
                    onChange={() => onToggle(slot.key)}
                  />
                  Keep
                </label>
                <button type="button" className="h-11 text-xs text-muted" onClick={() => onSkip(slot.key)}>
                  Skip
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="scan-stage border-t border-line px-4 pt-3">
        <div className="mb-2 flex items-baseline justify-between">
          <p className="text-xs tracking-widest text-faint uppercase">Sourced on the page</p>
          <p className="font-display text-3xl tabular-nums">{priced ? money(sourced) : "—"}</p>
        </div>
        <Button full disabled={busy || selected.length === 0} onClick={onAdd}>
          {busy ? "Saving…" : "Add selected to Vault"}
        </Button>
      </div>
    </div>
  );
}
