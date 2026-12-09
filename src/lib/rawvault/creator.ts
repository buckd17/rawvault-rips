import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { cashAppLabel } from "@/lib/rawvault/cashapp";

export const CREATOR_EMAIL = "buckd17@gmail.com";
const CREATOR_PASSWORD = process.env.CREATOR_PASSWORD?.trim() || "";

export function isCreatorEmail(email: string | null | undefined) {
  return email?.trim().toLowerCase() === CREATOR_EMAIL;
}

export async function grantCreator(sql: Sql, userId: string) {
  const rows = await sql<{ email: string }>`select email from "user" where id = ${userId}`;
  if (!isCreatorEmail(rows[0]?.email)) return false;
  await sql`
    insert into vault_profiles (user_id, plan, billing)
    values (${userId}, 'creator', 'creator')
    on conflict (user_id) do update set plan = 'creator', billing = 'creator'
  `;
  await sql`
    insert into house_desk (id, owner_id, payout_note)
    values ('house', ${userId}, ${cashAppLabel()})
    on conflict (id) do update set owner_id = excluded.owner_id, updated_at = now()
  `;
  return true;
}

export const ensureCreatorAccount = createServerFn({ method: "POST" }).handler(async () => {
  const sql = await getSql();
  const existing = await sql<{ id: string }>`select id from "user" where lower(email) = ${CREATOR_EMAIL}`;
  if (!existing[0] && CREATOR_PASSWORD.length >= 8) {
    const { auth } = await import("@/lib/auth/server");
    await auth.api.signUpEmail({
      body: { email: CREATOR_EMAIL, password: CREATOR_PASSWORD, name: "Buck" },
    });
  }
  await sql`update "user" set "emailVerified" = true where lower(email) = ${CREATOR_EMAIL}`;
  const user = await sql<{ id: string }>`select id from "user" where lower(email) = ${CREATOR_EMAIL}`;
  if (user[0]) await grantCreator(sql, user[0].id);
  return { ok: true as const };
});
