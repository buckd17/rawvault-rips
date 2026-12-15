import { emailIsVerified } from "../rawvault/creator-match.ts";

/**
 * An unverified password account at CREATOR_EMAIL must not receive a session.
 * Verification (the inbox) is what makes that address the Creator.
 */
export function shouldBlockCreatorPasswordSignIn(
  email: string | null | undefined,
  emailVerified: unknown,
  hasPassword: boolean,
  configured: string | undefined,
): boolean {
  const want = (configured ?? "").trim().toLowerCase();
  if (!want || !hasPassword) return false;
  if ((email ?? "").trim().toLowerCase() !== want) return false;
  return !emailIsVerified(emailVerified);
}

/** Social sign-in must not attach itself to that unverified password row. */
export function shouldRefuseCreatorLink(
  providerId: string,
  email: string | null | undefined,
  emailVerified: unknown,
  hasPassword: boolean,
  configured: string | undefined,
): boolean {
  if (providerId === "credential") return false;
  return shouldBlockCreatorPasswordSignIn(email, emailVerified, hasPassword, configured);
}
