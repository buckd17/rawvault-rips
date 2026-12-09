import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { cashAppLabel } from "@/lib/rawvault/cashapp";
import { grantCreator } from "@/lib/rawvault/creator";
import { MONTHLY_CENTS, YEARLY_CENTS } from "@/lib/rawvault/limits";
import type { ApiFail } from "@/lib/rawvault/types";

function fail(error: string): ApiFail {
  return { ok: false, error };
}

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

async function ensureWallet(sql: Sql, userId: string) {
  await sql`
    insert into wallets (user_id, balance_cents) values (${userId}, 0)
    on conflict (user_id) do nothing
  `;
}

async function creditProfit(sql: Sql, amountCents: number, kind: string, refId: string | null) {
  await sql`
    insert into house_profit (id, amount_cents, kind, ref_id, status)
    values (${crypto.randomUUID()}, ${amountCents}, ${kind}, ${refId}, 'held')
  `;
}

export const getWallet = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ balanceCents: number }> => {
    const sql = await getSql();
    await ensureWallet(sql, context.userId);
    const rows = await sql<{ balance_cents: number }>`select balance_cents from wallets where user_id = ${context.userId}`;
    return { balanceCents: n(rows[0]?.balance_cents) };
  });

export const addBalance = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const cents = typeof input === "number" ? input : Number(input);
    if (![1000, 2500, 5000].includes(cents)) throw new Error("Pick $10, $25, or $50.");
    return cents;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: cents }): Promise<{ ok: true; balanceCents: number } | ApiFail> => {
    const sql = await getSql();
    await ensureWallet(sql, context.userId);
    const rows = await sql<{ balance_cents: number }>`
      update wallets set balance_cents = balance_cents + ${cents}
      where user_id = ${context.userId}
      returning balance_cents
    `;
    await sql`
      insert into wallet_entries (id, user_id, amount_cents, kind, note)
      values (${crypto.randomUUID()}, ${context.userId}, ${cents}, 'deposit', 'Added in the app')
    `;
    return { ok: true, balanceCents: n(rows[0]?.balance_cents) };
  });

export const payPro = createServerFn({ method: "POST" })
  .validator((input: unknown) => (input === "year" ? "year" : "month"))
  .middleware([authMiddleware])
  .handler(async ({ context, data: interval }): Promise<{ ok: true; balanceCents: number } | ApiFail> => {
    const cents = interval === "year" ? YEARLY_CENTS : MONTHLY_CENTS;
    const sql = await getSql();
    if (await grantCreator(sql, context.userId)) {
      await ensureWallet(sql, context.userId);
      const held = await sql<{ balance_cents: number }>`select balance_cents from wallets where user_id = ${context.userId}`;
      return { ok: true, balanceCents: n(held[0]?.balance_cents) };
    }
    await ensureWallet(sql, context.userId);
    const rows = await sql<{ balance_cents: number }>`
      update wallets set balance_cents = balance_cents - ${cents}
      where user_id = ${context.userId} and balance_cents >= ${cents}
      returning balance_cents
    `;
    if (!rows[0]) return fail("Not enough balance. Add funds in the app first.");
    await sql`
      insert into vault_profiles (user_id, plan, billing)
      values (${context.userId}, 'pro', 'app')
      on conflict (user_id) do update set plan = 'pro', billing = 'app'
    `;
    await sql`
      insert into wallet_entries (id, user_id, amount_cents, kind, note)
      values (${crypto.randomUUID()}, ${context.userId}, ${-cents}, 'pro', ${interval === "year" ? "Pro year" : "Pro month"})
    `;
    await creditProfit(sql, cents, interval === "year" ? "pro_year" : "pro_month", context.userId);
    return { ok: true, balanceCents: n(rows[0].balance_cents) };
  });

export const payHouseCut = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (id.length < 8) throw new Error("Missing deal.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: orderId }): Promise<{ ok: true; balanceCents: number } | ApiFail> => {
    const sql = await getSql();
    const orders = await sql<{ house_cents: number | null; house_paid: boolean; status: string }>`
      select house_cents, house_paid, status from pack_orders
      where id = ${orderId} and seller_id = ${context.userId}
    `;
    const order = orders[0];
    if (!order || order.status !== "sellback") return fail("The house cut is only due after a sell-back.");
    if (order.house_paid === true) return fail("That cut is already paid.");
    const cents = n(order.house_cents);
    if (cents < 1) return fail("Nothing is due.");
    await ensureWallet(sql, context.userId);
    const rows = await sql<{ balance_cents: number }>`
      update wallets set balance_cents = balance_cents - ${cents}
      where user_id = ${context.userId} and balance_cents >= ${cents}
      returning balance_cents
    `;
    if (!rows[0]) return fail("Not enough balance for the 20%. Add funds in the app.");
    await sql`
      update pack_orders set house_paid = true, refund_sent = true
      where id = ${orderId} and seller_id = ${context.userId}
    `;
    await sql`
      insert into wallet_entries (id, user_id, amount_cents, kind, note)
      values (${crypto.randomUUID()}, ${context.userId}, ${-cents}, 'house_cut', '20% sell-back cut')
    `;
    await creditProfit(sql, cents, "house_cut", orderId);
    return { ok: true, balanceCents: n(rows[0].balance_cents) };
  });

export const getProfit = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<{ heldCents: number; paidCents: number; payout: string }> => {
    const sql = await getSql();
    const rows = await sql<{ status: string; amount_cents: number }>`
      select status, amount_cents from house_profit
    `;
    let heldCents = 0;
    let paidCents = 0;
    for (const row of rows) {
      if (row.status === "paid_out") paidCents += n(row.amount_cents);
      else heldCents += n(row.amount_cents);
    }
    return { heldCents, paidCents, payout: cashAppLabel() };
  });

export const payoutProfit = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; amountCents: number; payout: string } | ApiFail> => {
    const sql = await getSql();
    const house = await sql<{ owner_id: string }>`select owner_id from house_desk where id = 'house'`;
    if (house[0] && house[0].owner_id !== context.userId) return fail("Only the house can pay out profit.");
    const rows = await sql<{ amount_cents: number }>`
      update house_profit set status = 'paid_out' where status = 'held' returning amount_cents
    `;
    const amountCents = rows.reduce((sum, row) => sum + n(row.amount_cents), 0);
    if (amountCents < 1) return fail("No profit is waiting.");
    return { ok: true, amountCents, payout: cashAppLabel() };
  });
