/** True only when the auth row says the email was verified. */
export function emailIsVerified(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

/**
 * The signed-in user is the Creator only when CREATOR_EMAIL is set and this
 * account's email matches it AND the email is verified. Signing up with the
 * address is not enough.
 */
export function creatorMatch(email: string | null | undefined, emailVerified: unknown, configured: string | undefined): boolean {
  const want = (configured ?? "").trim().toLowerCase();
  if (!want) return false;
  if (!emailIsVerified(emailVerified)) return false;
  return (email ?? "").trim().toLowerCase() === want;
}
