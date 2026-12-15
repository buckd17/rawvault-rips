function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Better Auth verification mail via Resend's HTTP API.
 * Missing config logs a warning and returns — signup must not crash.
 */
export async function sendVerificationEmail(data: {
  user: { email: string; name?: string };
  url: string;
  token: string;
}): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) {
    console.warn("[auth] RESEND_API_KEY or EMAIL_FROM is unset; verification email was not sent.");
    return;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [data.user.email],
        subject: "Verify your RawVault email",
        html: `<p>Confirm ${escapeHtml(data.user.email)} for RawVault.</p><p><a href="${escapeHtml(data.url)}">Verify email</a></p>`,
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      console.warn("[auth] Resend rejected the verification email.", res.status, text.slice(0, 300));
    }
  } catch (error) {
    console.warn("[auth] Verification email failed.", error instanceof Error ? error.message : error);
  }
}
