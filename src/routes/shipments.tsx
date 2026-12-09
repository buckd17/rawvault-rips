import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText } from "@/lib/rawvault/format";
import { getShipments, type ShipmentRow } from "@/lib/rawvault/shipments";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/shipments")({
  component: ShipmentsPage,
});

function ShipmentsPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [tab, setTab] = useState<"receive" | "ship">("receive");
  const [rows, setRows] = useState<{ receive: ShipmentRow[]; ship: ShipmentRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    void getShipments()
      .then(setRows)
      .catch((e) => setError(errText(e)));
  }, [user?.id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening shipments…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  const list = tab === "receive" ? rows?.receive ?? [] : rows?.ship ?? [];

  return (
    <Shell>
      <div className="flex flex-col gap-4">
        <header>
          <h1 className="font-display text-5xl">Shipments</h1>
          <p className="mt-2 text-sm text-muted">Cards still in someone’s hands. Custody is separate from who owns the card in the vault.</p>
        </header>
        {error ? <p className="text-sm text-down">{error}</p> : null}
        <div className="flex gap-2">
          <button type="button" className="text-sm text-steel" onClick={() => setTab("receive")}>
            To receive ({rows?.receive.length ?? 0})
          </button>
          <button type="button" className="text-sm text-steel" onClick={() => setTab("ship")}>
            To ship ({rows?.ship.length ?? 0})
          </button>
        </div>
        <ul className="divide-y divide-line border-t border-line">
          {list.map((row) => (
            <li key={`${row.kind}-${row.id}`} className="py-3">
              {row.kind === "card" ? (
                <Link to="/sales/$id" params={{ id: row.id }} className="text-sm text-steel">
                  {row.title}
                </Link>
              ) : (
                <Link to="/orders/$id" params={{ id: row.id }} className="text-sm text-steel">
                  {row.title}
                </Link>
              )}
              <p className="text-xs text-muted">
                {row.status}
                {row.tracking ? ` · ${row.carrier} ${row.tracking}` : ""} · {row.who}
              </p>
            </li>
          ))}
          {list.length === 0 ? <li className="py-3 text-sm text-muted">Nothing in this tab.</li> : null}
        </ul>
      </div>
    </Shell>
  );
}
