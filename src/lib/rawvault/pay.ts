import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { housePayoutLabel } from "@/lib/rawvault/payout-note";
import { isVerifiedCreator } from "@/lib/rawvault/creator";
import { readCreatorBooks } from "@/lib/rawvault/platform-revenue";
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

async function isHouseOwner(sql: Sql, userId: string) {
  return isVerifiedCreator(sql, userId);
}

export const getWallet = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ balanceCents: number }> => {
    const sql = await getSql();
    await ensureWallet(sql, context.userId);
    const rows = await sql<{ balance_cents: number }>`select balance_cents from wallets where user_id = ${context.userId}`;
    return { balanceCents: n(rows[0]?.balance_cents) };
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
  .handler(async ({ context }): Promise<
    | {
        ok: true;
        heldCents: number;
        paidCents: number;
        pendingFeeCents: number;
        subscriptionCents: number;
        payout: string;
      }
    | ApiFail
  > => {
    const sql = await getSql();
    if (!(await isHouseOwner(sql, context.userId))) return fail("Only the verified Creator can see platform revenue.");
    const books = await readCreatorBooks(sql);
    return {
      ok: true,
      heldCents: books.withdrawableFeeCents,
      paidCents: books.recordedFeeCents,
      pendingFeeCents: books.pendingFeeCents,
      subscriptionCents: books.subscriptionCents,
      payout: housePayoutLabel(),
    };
  });

export const payoutProfit = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; amountCents: number; payout: string } | ApiFail> => {
    const sql = await getSql();
    if (!(await isHouseOwner(sql, context.userId))) return fail("Only the verified Creator can record a platform payout.");
    const rows = await sql<{ amount_cents: number }>`
      update house_profit set status = 'paid_out'
      where status = 'held' and kind in ('return_fee', 'ship_fee', 'sale_fee')
      returning amount_cents
    `;
    const amountCents = rows.reduce((sum, row) => sum + n(row.amount_cents), 0);
    if (amountCents < 1) return fail("No withdrawable platform fee is waiting.");
    return { ok: true, amountCents, payout: housePayoutLabel() };
  });
