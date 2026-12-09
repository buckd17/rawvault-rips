import type { Sql } from "@/lib/db";
import { creatorMatch, emailIsVerified } from "@/lib/rawvault/creator-match";
import { setEntitlement } from "@/lib/rawvault/entitlements";
import { housePayoutNote } from "@/lib/rawvault/payout-note";

export { creatorMatch, emailIsVerified } from "@/lib/rawvault/creator-match";

export function creatorEmail(): string {
  return (process.env.CREATOR_EMAIL ?? "").trim().toLowerCase();
}

type UserRow = { email: string | null; email_verified: unknown };

async function userRow(sql: Sql, userId: string): Promise<UserRow | null> {
  const rows = await sql<UserRow>`
    select email, "emailVerified" as email_verified from "user" where id = ${userId}
  `;
  return rows[0] ?? null;
}

export async function isVerifiedCreator(sql: Sql, userId: string): Promise<boolean> {
  if (!userId) return false;
  const row = await userRow(sql, userId);
  if (!row) return false;
  return creatorMatch(row.email, row.email_verified, creatorEmail());
}

async function creatorActive(sql: Sql, userId: string): Promise<boolean> {
  const rows = await sql<{ active: unknown }>`
    select active from entitlements where user_id = ${userId} and source = 'creator'
  `;
  return emailIsVerified(rows[0]?.active);
}

/** Grant or revoke Creator from the verified email. Never from a client claim. */
export async function grantCreator(sql: Sql, userId: string): Promise<boolean> {
  const ok = await isVerifiedCreator(sql, userId);
  if (!ok) {
    if (await creatorActive(sql, userId)) {
      await setEntitlement(sql, userId, "creator", false, null);
      await sql`update house_desk set owner_id = '' where id = 'house' and owner_id = ${userId}`;
    }
    return false;
  }
  await setEntitlement(sql, userId, "creator", true, "creator-email");
  const others = await sql<{ user_id: string }>`
    select user_id from entitlements
    where source = 'creator' and active = true and user_id <> ${userId}
  `;
  for (const other of others) {
    await setEntitlement(sql, other.user_id, "creator", false, null);
  }
  const note = housePayoutNote();
  await sql`
    insert into house_desk (id, owner_id, payout_note)
    values ('house', ${userId}, ${note})
    on conflict (id) do update
      set owner_id = excluded.owner_id,
          payout_note = case
            when excluded.payout_note <> '' then excluded.payout_note
            else house_desk.payout_note
          end,
          updated_at = now()
  `;
  return true;
}
