import { ScannerScreen } from "@/components/scan/scanner-screen";
import { Shell } from "@/components/shell";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useClientReady } from "@/lib/rawvault/use-ready";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/scan")({
  component: ScanPage,
});

function ScanPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  if (!ready || isPending) {
    return (
      <Shell>
        <p className="text-sm text-muted">Opening the scanner…</p>
      </Shell>
    );
  }
  if (!user) return <RedirectToSignIn />;
  return <ScannerScreen />;
}
