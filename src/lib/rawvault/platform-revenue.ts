import { createServerFn } from "@tanstack/react-start";
import type { Sql } from "@/lib/db";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { isVerifiedCreator } from "@/lib/rawvault/creator";
import type { ApiFail } from "@/lib/rawvault/types";

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

async function insertFee(sql: Sql, cents: number, kind: string, refId: string, status: "pending" | "held") {
  if (cents <= 0 || !refId) return;
  await sql`
    insert into house_profit (id, amount_cents, kind, ref_id, status)
    select ${crypto.randomUUID()}, ${cents}, ${kind}, ${refId}, ${status}
    where not exists (select 1 from house_profit where ref_id = ${refId} and kind = ${kind} and status <> 'void')
  `;
}

/** Pack or single-card platform fee, not withdrawable until tracking is saved. */
export async function queuePlatformFee(sql: Sql, refId: string, cents: number, kind: "ship_fee" | "sale_fee" = "ship_fee") {
  await insertFee(sql, cents, kind, refId, "pending");
}

/** Tracking number is in. Moves a queued fee to withdrawable. Does not invent a fee that was never queued. */
export async function releasePlatformFee(sql: Sql, refId: string, kind: "ship_fee" | "sale_fee" = "ship_fee") {
  await sql`
    update house_profit set status = 'held'
    where ref_id = ${refId} and kind = ${kind} and status = 'pending'
  `;
}

/** Pack ship: release the queued fee, or record it now if payment never queued one. */
export async function settleShipFee(sql: Sql, refId: string, cents: number) {
  const updated = await sql<{ id: string }>`
    update house_profit set status = 'held'
    where ref_id = ${refId} and kind = 'ship_fee' and status = 'pending'
    returning id
  `;
  if (updated[0]) return;
  await insertFee(sql, cents, "ship_fee", refId, "held");
}

export async function voidPlatformFee(sql: Sql, refId: string, kind: "ship_fee" | "sale_fee" = "ship_fee") {
  await sql`
    update house_profit set status = 'void'
    where ref_id = ${refId} and kind = ${kind} and status = 'pending'
  `;
}

/** Return fee is withdrawable as soon as the cards are back with the seller. */
export async function recordReturnFee(sql: Sql, refId: string, cents: number) {
  await insertFee(sql, cents, "return_fee", refId, "held");
}

/** Subscription cash already collected by the platform Stripe or Whop account. */
export async function recordSubscription(sql: Sql, kind: "subscription_stripe" | "subscription_whop", refId: string, cents: number) {
  await insertFee(sql, cents, kind, refId, "held");
}

const FEE_KINDS = ["return_fee", "ship_fee", "sale_fee"];
const SUB_KINDS = ["subscription_stripe", "subscription_whop"];

export type CreatorBooks = {
  ok: true;
  subscriptionCents: number;
  pendingFeeCents: number;
  withdrawableFeeCents: number;
  recordedFeeCents: number;
  frozenFeeCents: number;
  lines: { id: string; kind: string; amountCents: number; status: string; refId: string }[];
};

export async function readCreatorBooks(sql: Sql): Promise<CreatorBooks> {
  const totals = await sql<{ kind: string; status: string; amount_cents: number }>`
    select kind, status, coalesce(sum(amount_cents), 0)::int as amount_cents
    from house_profit
    group by kind, status
  `;
  const rows = await sql<{ id: string; kind: string; amount_cents: number; status: string; ref_id: string | null }>`
    select id, kind, amount_cents, status, ref_id from house_profit
    where status <> 'void'
    order by created_at desc limit 24
  `;
  let subscriptionCents = 0;
  let pendingFeeCents = 0;
  let withdrawableFeeCents = 0;
  let recordedFeeCents = 0;
  let frozenFeeCents = 0;
  for (const row of totals) {
    const amount = n(row.amount_cents);
    if (row.status === "void") continue;
    if (SUB_KINDS.includes(row.kind)) subscriptionCents += amount;
    if (!FEE_KINDS.includes(row.kind)) continue;
    if (row.status === "pending") pendingFeeCents += amount;
    else if (row.status === "held") withdrawableFeeCents += amount;
    else if (row.status === "paid_out") recordedFeeCents += amount;
    else if (row.status === "frozen") frozenFeeCents += amount;
  }
  return {
    ok: true,
    subscriptionCents,
    pendingFeeCents,
    withdrawableFeeCents,
    recordedFeeCents,
    frozenFeeCents,
    lines: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      amountCents: n(row.amount_cents),
      status: row.status,
      refId: row.ref_id ?? "",
    })),
  };
}

export const getCreatorRevenue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<CreatorBooks | ApiFail> => {
    const sql = await getSql();
    if (!(await isVerifiedCreator(sql, context.userId))) return { ok: false, error: "Only the verified Creator can see platform revenue." };
    return readCreatorBooks(sql);
  });
