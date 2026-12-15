import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { stripe, stripeOn } from "@/lib/rawvault/stripe";
import type { ApiFail } from "@/lib/rawvault/types";
import { cashAvailable } from "@/lib/rawvault/wallet-math";

/** Newly deposited card funds stay on hold before they can be withdrawn. */
export const DEPOSIT_HOLD_DAYS = 7;

async function ensure(sql: Sql, userId: string) {
  await sql`insert into wallets (user_id, balance_cents) values (${userId}, 0) on conflict (user_id) do nothing`;
}

/**
 * Credit the cash wallet once per (user, kind, ref). Returns false when the
 * same deposit, earning, or return was already posted.
 */
export async function creditWallet(
  sql: Sql,
  userId: string,
  cents: number,
  kind: "deposit" | "earning" | "return",
  refId: string,
  note: string,
): Promise<boolean> {
  if (cents <= 0 || !refId) return false;
  await ensure(sql, userId);
  const inserted = await sql<{ id: string }>`
    insert into wallet_ledger (id, user_id, bucket, amount_cents, kind, ref_id, note)
    values (${crypto.randomUUID()}, ${userId}, 'wallet', ${cents}, ${kind}, ${refId}, ${note})
    on conflict (user_id, kind, ref_id) do nothing
    returning id
  `;
  if (!inserted[0]) return false;
  if (kind === "deposit") {
    await sql`
      update wallets
      set balance_cents = balance_cents + ${cents}, held_cents = held_cents + ${cents}
      where user_id = ${userId}
    `;
    await sql`
      insert into wallet_holds (id, user_id, amount_cents, available_at, ref_id)
      values (${crypto.randomUUID()}, ${userId}, ${cents}, now() + (${DEPOSIT_HOLD_DAYS} || ' days')::interval, ${refId})
      on conflict (ref_id) do nothing
    `;
  } else {
    await sql`update wallets set balance_cents = balance_cents + ${cents} where user_id = ${userId}`;
  }
  return true;
}

/** Seller's 90% waits here until a carrier and tracking number are saved. */
export async function queueEarning(sql: Sql, userId: string, cents: number, refId: string, note: string) {
  if (cents <= 0 || !refId) return false;
  await ensure(sql, userId);
  const inserted = await sql<{ id: string }>`
    insert into wallet_ledger (id, user_id, bucket, amount_cents, kind, ref_id, note)
    values (${crypto.randomUUID()}, ${userId}, 'pending', ${cents}, 'earning_pending', ${refId}, ${note})
    on conflict (user_id, kind, ref_id) do nothing
    returning id
  `;
  if (!inserted[0]) return false;
  await sql`update wallets set pending_cents = pending_cents + ${cents} where user_id = ${userId}`;
  return true;
}

/** Move a pending sale into the withdrawable balance. Idempotent. */
export async function releaseEarning(sql: Sql, userId: string, cents: number, refId: string, note: string) {
  if (cents <= 0 || !refId) return false;
  await ensure(sql, userId);
  const blocked = await sql<{ id: string }>`
    select id from wallet_freezes
    where user_id = ${userId} and ref_id = ${refId} and blocks_release = true
    limit 1
  `;
  if (blocked[0]) return false;
  const inserted = await sql<{ id: string }>`
    insert into wallet_ledger (id, user_id, bucket, amount_cents, kind, ref_id, note)
    values (${crypto.randomUUID()}, ${userId}, 'wallet', ${cents}, 'earning', ${refId}, ${note})
    on conflict (user_id, kind, ref_id) do nothing
    returning id
  `;
  if (!inserted[0]) return false;
  await sql`
    update wallets
    set pending_cents = greatest(0, pending_cents - ${cents}),
        balance_cents = balance_cents + ${cents}
    where user_id = ${userId}
  `;
  return true;
}

export async function voidPendingEarning(sql: Sql, userId: string, refId: string) {
  const rows = await sql<{ amount_cents: number }>`
    select amount_cents from wallet_ledger
    where user_id = ${userId} and kind = 'earning_pending' and ref_id = ${refId}
  `;
  const cents = Number(rows[0]?.amount_cents) || 0;
  if (cents <= 0) return;
  const cleared = await sql<{ id: string }>`
    insert into wallet_ledger (id, user_id, bucket, amount_cents, kind, ref_id, note)
    values (${crypto.randomUUID()}, ${userId}, 'pending', ${-cents}, 'earning_void', ${refId}, 'Return replaced the pending sale')
    on conflict (user_id, kind, ref_id) do nothing
    returning id
  `;
  if (!cleared[0]) return;
  await sql`update wallets set pending_cents = greatest(0, pending_cents - ${cents}) where user_id = ${userId}`;
}

export async function releaseMatureHolds(sql: Sql, userId: string) {
  const rows = await sql<{ amount_cents: number }>`
    update wallet_holds set amount_cents = 0
    where user_id = ${userId} and amount_cents > 0 and available_at <= now()
    returning amount_cents
  `;
  const released = rows.reduce((sum, row) => sum + Number(row.amount_cents || 0), 0);
  if (released > 0) {
    await sql`
      update wallets set held_cents = greatest(0, held_cents - ${released}) where user_id = ${userId}
    `;
  }
}

/** Spend wallet cash on a purchase. Never moves vault value. */
export async function spendWallet(sql: Sql, userId: string, cents: number, refId: string): Promise<number> {
  if (cents <= 0) return 0;
  await ensure(sql, userId);
  await releaseMatureHolds(sql, userId);
  const prior = await sql<{ amount_cents: number }>`
    select amount_cents from wallet_ledger
    where user_id = ${userId} and kind = ${"spend:" + refId} and ref_id = ${refId}
  `;
  if (prior[0]) return Math.abs(Number(prior[0].amount_cents) || 0);
  const rows = await sql<{ balance_cents: number; held_cents: number; frozen_cents: number }>`
    select balance_cents, held_cents, frozen_cents from wallets where user_id = ${userId}
  `;
  const have = cashAvailable(Number(rows[0]?.balance_cents) || 0, 0, Number(rows[0]?.frozen_cents) || 0).spendableCents;
  const use = Math.min(have, cents);
  if (use <= 0) return 0;
  const updated = await sql`
    update wallets
    set balance_cents = balance_cents - ${use},
        held_cents = greatest(0, held_cents - ${use})
    where user_id = ${userId} and balance_cents - frozen_cents >= ${use}
    returning balance_cents
  `;
  if (!updated[0]) return 0;
  await sql`
    insert into wallet_ledger (id, user_id, bucket, amount_cents, kind, ref_id, note)
    values (${crypto.randomUUID()}, ${userId}, 'wallet', ${-use}, ${"spend:" + refId}, ${refId}, 'Paid from wallet')
  `;
  await sql`
    delete from wallet_ledger
    where user_id = ${userId} and kind = 'checkout_refund' and ref_id = ${refId}
  `;
  return use;
}

/**
 * Put a checkout hold back once. The ledger row is the idempotency key, so a
 * webhook retry and a second click cannot credit the wallet twice. The spend
 * row is removed so a later attempt on the same deal can deduct again.
 */
export async function refundCheckoutWallet(sql: Sql, userId: string, cents: number, refId: string): Promise<boolean> {
  if (cents <= 0 || !userId || !refId) return false;
  await ensure(sql, userId);
  const id = crypto.randomUUID();
  const inserted = await sql<{ id: string }>`
    insert into wallet_ledger (id, user_id, bucket, amount_cents, kind, ref_id, note)
    values (${id}, ${userId}, 'wallet', ${cents}, 'checkout_refund', ${refId}, 'Checkout cancelled')
    on conflict (user_id, kind, ref_id) do nothing
    returning id
  `;
  if (!inserted[0]) return false;
  try {
    await sql`update wallets set balance_cents = balance_cents + ${cents} where user_id = ${userId}`;
    await sql`
      delete from wallet_ledger
      where user_id = ${userId} and kind = ${"spend:" + refId} and ref_id = ${refId}
    `;
  } catch (error) {
    await sql`delete from wallet_ledger where id = ${id}`;
    throw error;
  }
  return true;
}

export async function restoreWallet(sql: Sql, userId: string, cents: number, refId: string) {
  await creditWallet(sql, userId, cents, "return", `restore:${refId}`, "Purchase cancelled");
}

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

export const getWalletSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await ensure(sql, context.userId);
    await releaseMatureHolds(sql, context.userId);
    const rows = await sql<{ balance_cents: number; held_cents: number; pending_cents: number; frozen_cents: number }>`
      select balance_cents, held_cents, pending_cents, frozen_cents from wallets where user_id = ${context.userId}
    `;
    const balance = n(rows[0]?.balance_cents);
    const held = n(rows[0]?.held_cents);
    const pending = n(rows[0]?.pending_cents);
    const frozen = n(rows[0]?.frozen_cents);
    const ledger = await sql<{ id: string; amount_cents: number; kind: string; note: string; created_at: string }>`
      select id, amount_cents, kind, note, created_at from wallet_ledger
      where user_id = ${context.userId} order by created_at desc limit 40
    `;
    return {
      balanceCents: balance,
      heldCents: held,
      pendingCents: pending,
      frozenCents: frozen,
      withdrawableCents: cashAvailable(balance, held, frozen).withdrawableCents,
      ledger: ledger.map((row) => ({
        id: row.id,
        amountCents: n(row.amount_cents),
        kind: row.kind,
        note: row.note,
        createdAt: String(row.created_at),
      })),
    };
  });

export const startDeposit = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const cents = Number(row.cents);
    const origin = typeof row.origin === "string" ? row.origin : "";
    if (![1000, 2500, 5000].includes(cents)) throw new Error("Pick $10, $25, or $50.");
    return { cents, origin };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; url: string } | ApiFail> => {
    if (!stripeOn()) return { ok: false, error: "Add STRIPE_SECRET_KEY before deposits." };
    let origin: URL;
    try {
      origin = new URL(data.origin);
    } catch {
      return { ok: false, error: "Checkout could not read this site." };
    }
    const success = `${origin.origin}/earnings?session_id={CHECKOUT_SESSION_ID}`;
    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("cancel_url", `${origin.origin}/earnings`);
    params.set("client_reference_id", context.userId);
    params.set("metadata[kind]", "deposit");
    params.set("metadata[user_id]", context.userId);
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][unit_amount]", String(data.cents));
    params.set("line_items[0][price_data][product_data][name]", "RawVault wallet deposit");
    const body = `${params.toString()}&success_url=${encodeURIComponent(success).replace("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}")}`;
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json()) as { url?: string; error?: { message?: string } };
    if (!res.ok || !json.url) return { ok: false, error: json.error?.message || "Deposit checkout failed." };
    return { ok: true, url: json.url };
  });

export const withdrawEarnings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; amountCents: number } | ApiFail> => {
    const sql = await getSql();
    await releaseMatureHolds(sql, context.userId);
    const rows = await sql<{ balance_cents: number; held_cents: number; frozen_cents: number }>`
      select balance_cents, held_cents, frozen_cents from wallets where user_id = ${context.userId}
    `;
    const amount = cashAvailable(n(rows[0]?.balance_cents), n(rows[0]?.held_cents), n(rows[0]?.frozen_cents)).withdrawableCents;
    if (amount < 100) return { ok: false, error: "At least $1 must be free of the deposit hold and any dispute freeze." };
    const account = await sql<{ account_id: string; payouts_enabled: boolean | string }>`
      select account_id, payouts_enabled from stripe_accounts where user_id = ${context.userId}
    `;
    const payoutsOn =
      account[0]?.payouts_enabled === true ||
      account[0]?.payouts_enabled === "t" ||
      account[0]?.payouts_enabled === "true";
    if (!account[0]?.account_id || !payoutsOn) {
      return { ok: false, error: "Finish Stripe payout setup before you withdraw." };
    }
    const id = crypto.randomUUID();
    const claimed = await sql<{ id: string }>`
      update wallets set balance_cents = balance_cents - ${amount}
      where user_id = ${context.userId} and balance_cents - held_cents - frozen_cents >= ${amount}
      returning user_id as id
    `;
    if (!claimed[0]) return { ok: false, error: "That balance is on hold or already withdrawn." };
    await sql`
      insert into payout_requests (id, user_id, amount_cents, status)
      values (${id}, ${context.userId}, ${amount}, 'pending')
    `;
    try {
      const transfer = await stripe<{ id: string }>("POST", "transfers", {
        amount: String(amount),
        currency: "usd",
        destination: account[0].account_id,
        "metadata[payout_id]": id,
      });
      await sql`update payout_requests set stripe_payout = ${transfer.id}, status = 'paid' where id = ${id}`;
      await sql`
        insert into wallet_ledger (id, user_id, bucket, amount_cents, kind, ref_id, note)
        values (${crypto.randomUUID()}, ${context.userId}, 'wallet', ${-amount}, ${"payout:" + id}, ${id}, 'Withdrawal to Stripe Connect')
      `;
      return { ok: true, amountCents: amount };
    } catch (error) {
      await sql`update wallets set balance_cents = balance_cents + ${amount} where user_id = ${context.userId}`;
      await sql`update payout_requests set status = 'failed' where id = ${id}`;
      return { ok: false, error: error instanceof Error ? error.message : "Withdrawal failed." };
    }
  });
