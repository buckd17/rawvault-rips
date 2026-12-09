import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { buttonClasses } from "@/components/ui/button";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { listAlerts } from "@/lib/rawvault/api";
import { errText, money } from "@/lib/rawvault/format";
import type { AlertRow } from "@/lib/rawvault/types";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/alerts")({
  component: AlertsPage,
});

function AlertsPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [rows, setRows] = useState<AlertRow[] | null>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    listAlerts()
      .then((res) => {
        if (cancel) return;
        if (!res.ok) {
          if (res.code === "pro") setLocked(true);
          else setError(res.error);
          return;
        }
        setRows(res.alerts);
      })
      .catch((e) => {
        if (!cancel) setError(errText(e));
      });
    return () => {
      cancel = true;
    };
  }, [user?.id]);

  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Checking alerts…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  return (
    <Shell>
      <header className="max-w-xl">
        <h1 className="font-display text-5xl">Alerts</h1>
        <p className="mt-2 text-sm text-muted">
          They watch the last desk price. Reprice a card when you want a fresh band. Nothing here polls a marketplace.
        </p>
      </header>
      {error ? <p className="mt-4 text-sm text-down">{error}</p> : null}
      {locked ? (
        <div className="panel mt-6 p-4">
          <p className="font-display text-2xl">Alerts are a Pro tool.</p>
          <p className="mt-2 text-sm text-muted">Set a ceiling or a floor on a holding. The desk flags it when the stored price crosses.</p>
          <Link to="/pricing" className={buttonClasses("primary") + " mt-4"}>
            Open Pro
          </Link>
        </div>
      ) : null}
      {rows && rows.length === 0 ? <p className="mt-6 text-sm text-muted">No alerts armed. Open a card and set a price.</p> : null}
      {rows && rows.length > 0 ? (
        <ul className="mt-6 divide-y divide-line">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-3 py-3">
              <Link to="/holding/$id" params={{ id: row.id }} className="text-sm">
                {row.title}
              </Link>
              <span className="text-right text-sm tabular-nums text-muted">
                {money(row.valueCents)}
                <br />
                {row.state === "armed"
                  ? "Armed"
                  : row.state === "above"
                    ? `Above ${money(row.above)}`
                    : `Below ${money(row.below)}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Shell>
  );
}
