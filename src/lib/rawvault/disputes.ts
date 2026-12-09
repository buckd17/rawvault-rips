import type { Sql } from "@/lib/db";

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function idOf(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && value && "id" in value && typeof (value as { id?: unknown }).id === "string") {
    return (value as { id: string }).id;
  }
  return "";
}

export async function rememberCharge(
  sql: Sql,
  input: { chargeId: string; paymentIntent: string; userId: string; kind: string; refId: string; amountCents: number },
) {
  if (!input.userId || !input.refId || input.amountCents <= 0) return;
  if (!input.chargeId && !input.paymentIntent) return;
  const id = input.chargeId || input.paymentIntent;
  await sql`
    insert into stripe_charges (id, charge_id, payment_intent, user_id, kind, ref_id, amount_cents)
    values (
      ${id},
      ${input.chargeId || null},
      ${input.paymentIntent || null},
      ${input.userId},
      ${input.kind},
      ${input.refId},
      ${input.amountCents}
    )
    on conflict (kind, ref_id) do update set
      charge_id = coalesce(excluded.charge_id, stripe_charges.charge_id),
      payment_intent = coalesce(excluded.payment_intent, stripe_charges.payment_intent)
  `;
}

async function noteFreeze(
  sql: Sql,
  userId: string,
  cents: number,
  kind: string,
  refId: string,
  chargeId: string,
  blocksRelease: boolean,
) {
  if (!userId || cents <= 0 || !refId) return;
  await sql`insert into wallets (user_id, balance_cents) values (${userId}, 0) on conflict (user_id) do nothing`;
  const inserted = await sql<{ id: string }>`
    insert into wallet_freezes (id, user_id, amount_cents, kind, ref_id, charge_id, blocks_release)
    values (${crypto.randomUUID()}, ${userId}, ${cents}, ${kind}, ${refId}, ${chargeId}, ${blocksRelease})
    on conflict (user_id, kind, ref_id) do nothing
    returning id
  `;
  if (!inserted[0] || blocksRelease) return;
  await sql`update wallets set frozen_cents = frozen_cents + ${cents} where user_id = ${userId}`;
}

async function freezeSale(sql: Sql, sellerId: string, buyerId: string, orderId: string, chargeId: string, fallbackCents: number) {
  const released = await sql<{ amount_cents: number }>`
    select amount_cents from wallet_ledger
    where user_id = ${sellerId} and kind = 'earning' and ref_id = ${orderId}
  `;
  const pending = await sql<{ amount_cents: number }>`
    select amount_cents from wallet_ledger
    where user_id = ${sellerId} and kind = 'earning_pending' and ref_id = ${orderId}
  `;
  if (released[0]) {
    await noteFreeze(sql, sellerId, n(released[0].amount_cents), "earning", orderId, chargeId, false);
  } else {
    const pendingCents = n(pending[0]?.amount_cents) || fallbackCents;
    await noteFreeze(sql, sellerId, pendingCents, "earning_pending", orderId, chargeId, true);
  }
  const returned = await sql<{ amount_cents: number }>`
    select amount_cents from wallet_ledger
    where user_id = ${buyerId} and kind = 'return' and ref_id = ${orderId}
  `;
  if (returned[0]) await noteFreeze(sql, buyerId, n(returned[0].amount_cents), "return", orderId, chargeId, false);
  await sql`
    update house_profit set status = 'frozen'
    where ref_id = ${orderId} and status in ('pending', 'held')
  `;
}

/** charge.dispute.created: freeze the wallet cash and earnings tied to that charge. */
export async function freezeDisputedCharge(
  sql: Sql,
  dispute: { id?: string; charge?: unknown; payment_intent?: unknown; amount?: number },
) {
  const charge = idOf(dispute.charge);
  const paymentIntent = idOf(dispute.payment_intent);
  if (!charge && !paymentIntent) return;
  const noted = await sql<{ user_id: string; kind: string; ref_id: string; amount_cents: number }>`
    select user_id, kind, ref_id, amount_cents from stripe_charges
    where (${charge} <> '' and charge_id = ${charge})
       or (${paymentIntent} <> '' and payment_intent = ${paymentIntent})
  `;
  const packs = charge
    ? await sql<{ id: string; buyer_id: string; seller_id: string; price_cents: number }>`
        select id, buyer_id, seller_id, price_cents from pack_orders where stripe_charge = ${charge}
      `
    : [];
  const cards = charge
    ? await sql<{ id: string; buyer_id: string; seller_id: string; price_cents: number }>`
        select id, buyer_id, seller_id, price_cents from card_orders where stripe_charge = ${charge}
      `
    : [];
  for (const row of noted) {
    if (row.kind === "deposit") {
      await noteFreeze(sql, row.user_id, n(row.amount_cents), "deposit", row.ref_id, charge || paymentIntent, false);
    }
  }
  for (const row of packs) {
    await freezeSale(sql, row.seller_id, row.buyer_id, row.id, charge, Math.round(n(row.price_cents) * 0.9));
  }
  for (const row of cards) {
    await freezeSale(sql, row.seller_id, row.buyer_id, row.id, charge, Math.round(n(row.price_cents) * 0.9));
  }
  if (!packs.length && !cards.length) {
    for (const row of noted) {
      if (row.kind === "pack" || row.kind === "card") {
        const seller = row.kind === "card"
          ? await sql<{ seller_id: string; buyer_id: string; price_cents: number }>`
              select seller_id, buyer_id, price_cents from card_orders where id = ${row.ref_id}
            `
          : await sql<{ seller_id: string; buyer_id: string; price_cents: number }>`
              select seller_id, buyer_id, price_cents from pack_orders where id = ${row.ref_id}
            `;
        if (seller[0]) {
          await freezeSale(sql, seller[0].seller_id, seller[0].buyer_id, row.ref_id, charge || paymentIntent, Math.round(n(seller[0].price_cents) * 0.9));
        }
      }
    }
  }
}
