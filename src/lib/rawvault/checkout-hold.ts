import type { Sql } from "@/lib/db";
import { refundCheckoutWallet } from "@/lib/rawvault/balances";

/** Stripe's minimum checkout lifetime is 30 minutes. Stay just above it. */
export const CHECKOUT_TTL_SECONDS = 32 * 60;

export function checkoutExpiresAt(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000) + CHECKOUT_TTL_SECONDS;
}

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

async function returnHeldWallet(sql: Sql, userId: string, cents: number, orderId: string, table: "pack_orders" | "card_orders") {
  if (cents <= 0) return;
  await refundCheckoutWallet(sql, userId, cents, orderId);
  if (table === "pack_orders") {
    await sql`update pack_orders set wallet_cents = 0 where id = ${orderId}`;
  } else {
    await sql`update card_orders set wallet_cents = 0 where id = ${orderId}`;
  }
}

/** Cancel an unpaid pack deal, return the wallet hold, and put the pack back up. */
export async function abandonPackCheckout(sql: Sql, orderId: string) {
  const rows = await sql<{ buyer_id: string; pack_id: string; wallet_cents: number; status: string }>`
    select buyer_id, pack_id, wallet_cents, status from pack_orders where id = ${orderId}
  `;
  const order = rows[0];
  if (!order || (order.status !== "committed" && order.status !== "cancelled")) return;
  await returnHeldWallet(sql, order.buyer_id, n(order.wallet_cents), orderId, "pack_orders");
  if (order.status === "committed") {
    const cancelled = await sql<{ pack_id: string }>`
      update pack_orders set status = 'cancelled'
      where id = ${orderId} and status = 'committed'
      returning pack_id
    `;
    if (!cancelled[0]) return;
  }
  await sql`update packs set status = 'open' where id = ${order.pack_id} and status = 'held'`;
}

/** Cancel an unpaid card deal, return the wallet hold, and reopen the listing. */
export async function abandonCardCheckout(sql: Sql, orderId: string) {
  const rows = await sql<{ buyer_id: string; listing_id: string; wallet_cents: number; status: string }>`
    select buyer_id, listing_id, wallet_cents, status from card_orders where id = ${orderId}
  `;
  const order = rows[0];
  if (!order || (order.status !== "committed" && order.status !== "cancelled")) return;
  await returnHeldWallet(sql, order.buyer_id, n(order.wallet_cents), orderId, "card_orders");
  if (order.status === "committed") {
    await sql`update card_orders set status = 'cancelled' where id = ${orderId} and status = 'committed'`;
  }
  await sql`update card_listings set status = 'open' where id = ${order.listing_id} and status = 'held'`;
}
