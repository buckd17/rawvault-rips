import type { Sql } from "@/lib/db";

export type EntitlementSource = "stripe" | "whop" | "creator";

export type PlanFlags = {
  plan: "free" | "pro" | "creator";
  billing: string;
  stripe: boolean;
  whop: boolean;
  creator: boolean;
};

function on(v: unknown) {
  return v === true || v === "t" || v === "true" || v === 1;
}

export async function setEntitlement(
  sql: Sql,
  userId: string,
  source: EntitlementSource,
  active: boolean,
  externalId: string | null,
) {
  await sql`
    insert into entitlements (user_id, source, active, external_id, updated_at)
    values (${userId}, ${source}, ${active}, ${externalId}, now())
    on conflict (user_id, source) do update set
      active = excluded.active,
      external_id = coalesce(excluded.external_id, entitlements.external_id),
      updated_at = now()
  `;
  return recomputePlan(sql, userId);
}

export async function recomputePlan(sql: Sql, userId: string): Promise<PlanFlags> {
  await sql`insert into vault_profiles (user_id) values (${userId}) on conflict (user_id) do nothing`;
  const rows = await sql<{ source: string; active: boolean }>`
    select source, active from entitlements where user_id = ${userId}
  `;
  const active = new Set(rows.filter((row) => on(row.active)).map((row) => row.source));
  const stripe = active.has("stripe");
  const whop = active.has("whop");
  const creator = active.has("creator");
  let plan: PlanFlags["plan"] = "free";
  let billing = "none";
  if (creator) {
    plan = "creator";
    billing = "creator";
  } else if (stripe || whop) {
    plan = "pro";
    billing = [stripe ? "stripe" : "", whop ? "whop" : ""].filter(Boolean).join("+");
  }
  await sql`
    update vault_profiles set plan = ${plan}, billing = ${billing} where user_id = ${userId}
  `;
  return { plan, billing, stripe, whop, creator };
}

export async function userIdForStripeCustomer(sql: Sql, customerId: string): Promise<string | null> {
  if (!customerId) return null;
  const rows = await sql<{ user_id: string }>`
    select user_id from vault_profiles where stripe_customer_id = ${customerId} limit 1
  `;
  return rows[0]?.user_id ?? null;
}

export async function userIdForStripeSubscription(sql: Sql, subscriptionId: string): Promise<string | null> {
  if (!subscriptionId) return null;
  const rows = await sql<{ user_id: string }>`
    select user_id from vault_profiles where stripe_subscription_id = ${subscriptionId} limit 1
  `;
  return rows[0]?.user_id ?? null;
}
