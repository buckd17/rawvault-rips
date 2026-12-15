import { APIError } from "better-auth";
import { getSql } from "@/lib/db";
import { emailIsVerified } from "@/lib/rawvault/creator-match";
import { creatorEmail } from "@/lib/rawvault/creator";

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

export async function guardCreatorAccountLink(account: { userId: string; providerId: string }): Promise<false | void> {
  if (!account.userId || account.providerId === "credential") return;
  const configured = creatorEmail();
  if (!configured) return;
  const sql = await getSql();
  const users = await sql<{ email: string | null; verified: unknown }>`
    select email, "emailVerified" as verified from "user" where id = ${account.userId}
  `;
  const user = users[0];
  if (!user) return;
  const creds = await sql<{ password: string | null }>`
    select password from "account"
    where "userId" = ${account.userId} and "providerId" = 'credential'
  `;
  if (!shouldRefuseCreatorLink(account.providerId, user.email, user.verified, Boolean(creds[0]?.password), configured)) return;
  return false;
}

export async function blockUnverifiedCreatorSignIn(session: { userId: string }): Promise<void> {
  const configured = creatorEmail();
  if (!configured || !session.userId) return;
  const sql = await getSql();
  const users = await sql<{ email: string | null; verified: unknown }>`
    select email, "emailVerified" as verified from "user" where id = ${session.userId}
  `;
  const user = users[0];
  if (!user) return;
  const creds = await sql<{ password: string | null }>`
    select password from "account"
    where "userId" = ${session.userId} and "providerId" = 'credential' and password is not null
  `;
  if (!shouldBlockCreatorPasswordSignIn(user.email, user.verified, Boolean(creds[0]), configured)) return;
  throw APIError.from("FORBIDDEN", {
    code: "EMAIL_NOT_VERIFIED",
    message: "Verify your email before signing in with this address.",
  });
}

/**
 * If a verified social sign-in still lands on the unverified password row,
 * drop that password so the squatter credential cannot ride the verified session.
 */
export async function clearCreatorPasswordOnVerifiedOAuth(
  user: { id?: string; email?: string; emailVerified?: boolean },
  context: { path?: string } | null,
): Promise<void> {
  if (!user.id || !emailIsVerified(user.emailVerified)) return;
  const path = context?.path ?? "";
  if (!path.includes("callback")) return;
  const configured = creatorEmail();
  if (!configured || (user.email ?? "").trim().toLowerCase() !== configured) return;
  const sql = await getSql();
  await sql`
    update "account"
    set password = null, "updatedAt" = now()
    where "userId" = ${user.id} and "providerId" = 'credential' and password is not null
  `;
}
