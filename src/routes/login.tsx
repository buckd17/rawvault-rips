import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { Button, controlClass, Field } from "@/components/ui/button";
import { authClient, GROK_PROVIDERS, signIn } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { errText } from "@/lib/rawvault/format";
import { useClientReady } from "@/lib/rawvault/use-ready";

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

function LoginPage() {
  const ready = useClientReady();
  const { user, isPending } = useCurrentUserState();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (ready && !isPending && user) return <Navigate to="/" />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNote(null);
    if (password.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      const res =
        mode === "up"
          ? await authClient.signUp.email({ email, password, name: name || email, callbackURL: "/" })
          : await authClient.signIn.email({ email, password, callbackURL: "/" });
      if (res.error) {
        setError(res.error.message ?? "Sign-in failed.");
        setBusy(false);
        return;
      }
      window.location.assign("/");
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  return (
    <Shell dock={false}>
      <div className="mx-auto flex w-full max-w-sm flex-col gap-6">
        <div>
          <h1 className="font-display text-4xl">{mode === "up" ? "Open a desk" : "Sign in"}</h1>
          <p className="mt-2 text-sm text-muted">The vault stays on this account. Google, X, or email.</p>
        </div>
        <div className="flex flex-col gap-2">
          {GROK_PROVIDERS.map((p) => (
            <Button key={p.providerId} variant="line" full onClick={() => signIn(p.providerId, { callbackURL: "/" })}>
              Continue with {p.label}
            </Button>
          ))}
        </div>
        <form className="flex flex-col gap-3" onSubmit={submit}>
          {mode === "up" ? (
            <Field label="Name">
              <input className={controlClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </Field>
          ) : null}
          <Field label="Email">
            <input
              className={controlClass}
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </Field>
          <Field label="Password" hint="At least 8 characters.">
            <input
              className={controlClass}
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "up" ? "new-password" : "current-password"}
            />
          </Field>
          {error ? <p className="text-sm text-down">{error}</p> : null}
          {note ? <p className="text-sm text-muted">{note}</p> : null}
          <Button type="submit" full disabled={busy}>
            {busy ? "Working…" : mode === "up" ? "Create account" : "Sign in"}
          </Button>
        </form>
        <button
          type="button"
          className="text-sm text-muted"
          disabled={busy}
          onClick={() => {
            setError(null);
            setNote(null);
            if (!email.includes("@")) {
              setError("Enter your email, then resend the verification link.");
              return;
            }
            setBusy(true);
            void authClient
              .sendVerificationEmail({ email, callbackURL: "/" })
              .then((res) => {
                if (res.error) setError(res.error.message ?? "Could not send the verification email.");
                else setNote("Verification email sent. Open the link to confirm this address.");
              })
              .catch((err) => setError(errText(err)))
              .finally(() => setBusy(false));
          }}
        >
          Resend verification email
        </button>
        <button
          type="button"
          className="text-sm text-muted"
          onClick={() => {
            setMode(mode === "up" ? "in" : "up");
            setError(null);
          }}
        >
          {mode === "up" ? "Already have a desk? Sign in" : "New here? Create an account"}
        </button>
      </div>
    </Shell>
  );
}
