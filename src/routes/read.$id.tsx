import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ResultView } from "@/components/result-view";
import { HouseAd, Shell } from "@/components/shell";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { confirmCatalog, getScan, saveScan } from "@/lib/rawvault/api";
import { errText } from "@/lib/rawvault/format";
import type { PlanInfo, ScanView } from "@/lib/rawvault/types";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/read/$id")({
  component: ReadPage,
});

function ReadPage() {
  const { id } = Route.useParams();
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const [scan, setScan] = useState<ScanView | null>(null);
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    getScan({ data: id })
      .then((res) => {
        if (cancel) return;
        if (!res.ok) setError(res.error);
        else {
          setScan(res.scan);
          setPlan(res.plan);
        }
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
        <p className="text-sm text-muted">Pulling the read…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  if (error && /unauthorized/i.test(error)) return <RedirectToSignIn />;

  return (
    <Shell>
      <div className="mb-4 flex items-center justify-between">
        <Link to="/scan" className="text-sm text-muted">
          New scan
        </Link>
      </div>
      {error ? <p className="text-sm text-down">{error}</p> : null}
      {!scan && !error ? <p className="text-sm text-muted">Pulling the read…</p> : null}
      {plan && !plan.pro ? (
        <div className="mb-4">
          <HouseAd />
        </div>
      ) : null}
      {scan ? (
        <ResultView
          scan={scan}
          saving={saving}
          saveError={saveError}
          saved={scan.inVault}
          onSave={(purchase, condition) => {
            setSaving(true);
            setSaveError(null);
            saveScan({ data: { scanId: scan.id, purchase, condition } })
              .then(async (res) => {
                if (!res.ok) {
                  setSaveError(res.error);
                  setSaving(false);
                  return;
                }
                await navigate({ to: "/holding/$id", params: { id: res.id } });
              })
              .catch((e) => {
                setSaveError(errText(e));
                setSaving(false);
              });
          }}
          confirming={confirming}
          onConfirm={(candidate) => {
            setConfirming(true);
            setError(null);
            confirmCatalog({ data: { scanId: scan.id, source: candidate.source, catalogId: candidate.id } })
              .then(async (res) => {
                if (!res.ok) {
                  setError(res.error);
                  setConfirming(false);
                  return;
                }
                const next = await getScan({ data: id });
                if (next.ok) setScan(next.scan);
                setConfirming(false);
              })
              .catch((e) => {
                setError(errText(e));
                setConfirming(false);
              });
          }}
        />
      ) : null}
    </Shell>
  );
}
