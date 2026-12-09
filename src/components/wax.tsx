import { SlabFace } from "@/components/shell";
import type { PackFace } from "@/lib/rawvault/packs";

export function Wax({ window, label }: { window: PackFace | null; label: string }) {
  return (
    <div className="panel overflow-hidden p-3">
      <div className="flex aspect-[3/4] flex-col bg-subtle p-3">
        <p className="text-xs tracking-widest text-faint uppercase">Sealed</p>
        <div className="mt-3 min-h-0 flex-1 overflow-hidden bg-bg">
          {window?.image ? (
            <img src={window.image} alt="" className="card-photo h-full w-full object-contain" />
          ) : window ? (
            <SlabFace
              compact
              year={window.year}
              setName={window.setName}
              player={window.player || window.title}
              cardNumber={window.cardNumber}
              parallel={window.parallel}
              caption="Window"
            />
          ) : (
            <div className="flex h-full flex-col justify-end p-3">
              <p className="font-display text-3xl leading-tight">No window</p>
              <p className="mt-2 text-sm text-muted">The names stay sealed until the buyer rips it.</p>
            </div>
          )}
        </div>
        <p className="mt-3 truncate text-xs tracking-widest text-faint uppercase">{label}</p>
      </div>
    </div>
  );
}
