import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { creditWallet, queueEarning, refundCheckoutWallet, spendWallet } from "@/lib/rawvault/balances";
import { abandonCardCheckout, abandonPackCheckout, checkoutExpiresAt } from "@/lib/rawvault/checkout-hold";
import { closeDisputedCharge, freezeDisputedCharge, rememberCharge } from "@/lib/rawvault/disputes";
import { applyCardCheckout } from "@/lib/rawvault/listings";
import { queuePlatformFee, recordSubscription } from "@/lib/rawvault/platform-revenue";
import { applyInvoiceFailed, applyProCheckout, applySubscription } from "@/lib/rawvault/billing";
import { shipPayout } from "@/lib/rawvault/deal-math";
import { clip } from "@/lib/rawvault/format";
import { sellerTransferLegs } from "@/lib/rawvault/seller-transfer";
import { stripe, stripeOn, verifyStripe } from "@/lib/rawvault/stripe";
import type { ApiFail } from "@/lib/rawvault/types";

function fail(error: string): ApiFail {
  return { ok: false, error };
}

function on(v: unknown) {
  return v === true || v === "t" || v === "true";
}

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function originOf(raw: string) {
  let origin: URL;
  try {
    origin = new URL(raw);
  } catch {
    return null;
  }
  if (origin.protocol !== "http:" && origin.protocol !== "https:") return null;
  return origin.origin;
}

type Account = {
  id: string;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
};

async function saveAccount(sql: Sql, userId: string, account: Account) {
  await sql`
    insert into stripe_accounts (user_id, account_id, charges_enabled, payouts_enabled, details_submitted)
    values (
      ${userId}, ${account.id}, ${Boolean(account.charges_enabled)},
      ${Boolean(account.payouts_enabled)}, ${Boolean(account.details_submitted)}
    )
    on conflict (user_id) do update set
      account_id = excluded.account_id,
      charges_enabled = excluded.charges_enabled,
      payouts_enabled = excluded.payouts_enabled,
      details_submitted = excluded.details_submitted,
      updated_at = now()
  `;
}

export type ConnectState = {
  configured: boolean;
  accountId: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
};

export const getConnect = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<ConnectState> => {
    const sql = await getSql();
    const rows = await sql<{
      account_id: string;
      charges_enabled: boolean;
      payouts_enabled: boolean;
      details_submitted: boolean;
    }>`
      select account_id, charges_enabled, payouts_enabled, details_submitted
      from stripe_accounts where user_id = ${context.userId}
    `;
    const row = rows[0];
    return {
      configured: stripeOn(),
      accountId: row?.account_id ?? null,
      chargesEnabled: on(row?.charges_enabled),
      payoutsEnabled: on(row?.payouts_enabled),
      detailsSubmitted: on(row?.details_submitted),
    };
  });

export const startConnect = createServerFn({ method: "POST" })
  .validator((input: unknown) => (typeof input === "string" ? input : ""))
  .middleware([authMiddleware])
  .handler(async ({ context, data: originRaw }): Promise<{ ok: true; url: string } | ApiFail> => {
    if (!stripeOn()) return fail("Add STRIPE_SECRET_KEY before anyone can connect.");
    const origin = originOf(originRaw);
    if (!origin) return fail("Checkout could not read this site.");
    const sql = await getSql();
    const existing = await sql<{ account_id: string }>`
      select account_id from stripe_accounts where user_id = ${context.userId}
    `;
    let accountId = existing[0]?.account_id;
    if (!accountId) {
      const created = await stripe<Account>("POST", "accounts", {
        type: "express",
        country: "US",
        "capabilities[card_payments][requested]": "true",
        "capabilities[transfers][requested]": "true",
        "metadata[user_id]": context.userId,
      });
      accountId = created.id;
      await saveAccount(sql, context.userId, created);
    }
    const link = await stripe<{ url: string }>("POST", "account_links", {
      account: accountId,
      refresh_url: `${origin}/pricing?connect=refresh`,
      return_url: `${origin}/pricing?connect=return`,
      type: "account_onboarding",
    });
    return { ok: true, url: link.url };
  });

export const refreshConnect = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<ConnectState | ApiFail> => {
    if (!stripeOn()) return fail("Stripe is not configured.");
    const sql = await getSql();
    const rows = await sql<{ account_id: string }>`
      select account_id from stripe_accounts where user_id = ${context.userId}
    `;
    if (!rows[0]) return fail("Connect Stripe first.");
    const account = await stripe<Account>("GET", `accounts/${rows[0].account_id}`);
    await saveAccount(sql, context.userId, account);
    return {
      configured: true,
      accountId: account.id,
      chargesEnabled: Boolean(account.charges_enabled),
      payoutsEnabled: Boolean(account.payouts_enabled),
      detailsSubmitted: Boolean(account.details_submitted),
    };
  });

type Session = {
  id: string;
  url?: string;
  mode?: string;
  payment_status?: string;
  status?: string;
  client_reference_id?: string | null;
  amount_total?: number | null;
  payment_intent?: string | { id: string; latest_charge?: string | { id: string } } | null;
  metadata?: { kind?: string; order_id?: string; user_id?: string; seller_id?: string };
};

function paymentIntentId(session: Session) {
  const pi = session.payment_intent;
  if (!pi) return "";
  return typeof pi === "string" ? pi : pi.id;
}

function chargeId(session: Session) {
  const pi = session.payment_intent;
  if (!pi || typeof pi === "string") return "";
  const charge = pi.latest_charge;
  if (!charge) return "";
  return typeof charge === "string" ? charge : charge.id;
}

export async function applyCheckoutSession(sql: Sql, session: Session) {
  const paid = session.payment_status === "paid" || session.status === "complete";
  if (!paid) return;
  if (session.metadata?.kind !== "pack" || !session.metadata.order_id) return;
  {
    const orderId = session.metadata.order_id;
    const rows = await sql<{ id: string; pack_id: string; status: string }>`
      select id, pack_id, status from pack_orders where id = ${orderId}
    `;
    const order = rows[0];
    if (!order || order.status !== "committed") return;
    let charge = chargeId(session);
    const pi = paymentIntentId(session);
    if (pi && !charge) {
      const intent = await stripe<{ latest_charge?: string | { id: string } }>("GET", `payment_intents/${pi}`);
      const latest = intent.latest_charge;
      charge = !latest ? "" : typeof latest === "string" ? latest : latest.id;
    }
    await sql`
      update pack_orders
      set status = 'paid', stripe_session = ${session.id}, stripe_payment = ${pi}, stripe_charge = ${charge}
      where id = ${orderId} and status = 'committed'
    `;
    await sql`update packs set status = 'paid' where id = ${order.pack_id}`;
    const priced = await sql<{ seller_id: string; price_cents: number }>`
      select seller_id, price_cents from pack_orders where id = ${orderId}
    `;
    if (priced[0]) {
      const share = shipPayout(n(priced[0].price_cents));
      await queueEarning(sql, priced[0].seller_id, share.sellerCents, orderId, "Pack sale, pending shipment");
      await queuePlatformFee(sql, orderId, share.platformCents, "ship_fee");
      const buyer = await sql<{ buyer_id: string }>`select buyer_id from pack_orders where id = ${orderId}`;
      if (buyer[0] && (charge || pi)) {
        await rememberCharge(sql, {
          chargeId: charge,
          paymentIntent: pi,
          userId: buyer[0].buyer_id,
          kind: "pack",
          refId: orderId,
          amountCents: n(priced[0].price_cents),
        });
      }
    }
  }
}

export const startPackPay = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    return { orderId: clip(row.orderId, 80), origin: clip(row.origin, 200) };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; url: string } | ApiFail> => {
    const origin = originOf(data.origin);
    if (!origin) return fail("Checkout could not read this site.");
    const sql = await getSql();
    const orders = await sql<{
      id: string;
      seller_id: string;
      price_cents: number;
      status: string;
      title: string;
      stripe_session: string | null;
      wallet_cents: number;
    }>`
      select o.id, o.seller_id, o.price_cents, o.status, p.title, o.stripe_session, o.wallet_cents
      from pack_orders o join packs p on p.id = o.pack_id
      where o.id = ${data.orderId} and o.buyer_id = ${context.userId}
    `;
    const order = orders[0];
    if (!order || order.status !== "committed") return fail("This deal is not waiting on payment.");
    if (order.stripe_session?.startsWith("cs_") && stripeOn()) {
      const existing = await stripe<Session>("GET", `checkout/sessions/${order.stripe_session}`);
      if ((existing.status === "complete" || existing.payment_status === "paid") && existing.metadata?.kind === "pack") {
        await applyCheckoutSession(sql, existing);
        return { ok: true, url: `${origin}/orders/${order.id}` };
      }
      if (existing.status === "open" && existing.url) return { ok: true, url: existing.url };
      if (existing.status === "expired") {
        await abandonPackCheckout(sql, order.id);
        return fail("Checkout expired. The wallet hold was returned. Commit the pack again.");
      }
    }
    const seller = await sql<{ account_id: string; charges_enabled: boolean }>`
      select account_id, charges_enabled from stripe_accounts where user_id = ${order.seller_id}
    `;
    if (!on(seller[0]?.charges_enabled)) return fail("The seller has to finish Stripe Connect before you can pay.");
    const price = n(order.price_cents);
    const purse = await sql<{ balance_cents: number; frozen_cents: number }>`
      select balance_cents, frozen_cents from wallets where user_id = ${context.userId}
    `;
    const spendable = Math.max(0, n(purse[0]?.balance_cents) - n(purse[0]?.frozen_cents));
    if (spendable < price && !stripeOn()) return fail("Card pay needs STRIPE_SECRET_KEY. Wallet balance did not cover this pack.");
    const wallet = await spendWallet(sql, context.userId, price, order.id);
    const due = price - wallet;
    await sql`update pack_orders set wallet_cents = ${wallet} where id = ${order.id}`;
    if (due <= 0) {
      await sql`update pack_orders set status = 'paid' where id = ${order.id} and status = 'committed'`;
      await sql`update packs set status = 'paid' where id = (select pack_id from pack_orders where id = ${order.id})`;
      await queueEarning(sql, order.seller_id, shipPayout(price).sellerCents, order.id, "Pack sale, pending shipment");
      await queuePlatformFee(sql, order.id, shipPayout(price).platformCents, "ship_fee");
      return { ok: true, url: `${origin}/orders/${order.id}` };
    }
    const success = `${origin}/orders/${order.id}?session_id={CHECKOUT_SESSION_ID}`;
    let session: Session;
    try {
      session = await stripe<Session>("POST", "checkout/sessions", {
        mode: "payment",
        cancel_url: `${origin}/orders/${order.id}?credit=1`,
        client_reference_id: context.userId,
        expires_at: String(checkoutExpiresAt()),
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(due),
        "line_items[0][price_data][product_data][name]": order.title.slice(0, 80) || "Pack",
        "payment_intent_data[transfer_group]": order.id,
        "metadata[kind]": "pack",
        "metadata[order_id]": order.id,
        "metadata[user_id]": context.userId,
        success_url: success,
      });
    } catch (error) {
      await refundCheckoutWallet(sql, context.userId, wallet, order.id);
      await sql`update pack_orders set wallet_cents = 0 where id = ${order.id}`;
      return fail(error instanceof Error ? error.message : "Stripe did not open checkout.");
    }
    if (!session.url) {
      await refundCheckoutWallet(sql, context.userId, wallet, order.id);
      await sql`update pack_orders set wallet_cents = 0 where id = ${order.id}`;
      return fail("Stripe did not return a checkout link.");
    }
    await sql`update pack_orders set stripe_session = ${session.id} where id = ${order.id}`;
    return { ok: true, url: session.url };
  });

export const confirmPackPay = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw new Error("Missing checkout session.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: sessionId }): Promise<{ ok: true } | ApiFail> => {
    if (!stripeOn()) return fail("Stripe is not configured.");
    const session = await stripe<Session>("GET", `checkout/sessions/${sessionId}`, { "expand[]": "payment_intent" });
    if (session.metadata?.user_id !== context.userId && session.client_reference_id !== context.userId) {
      return fail("That checkout is not yours.");
    }
    const sql = await getSql();
    await applyCheckoutSession(sql, session);
    return { ok: true };
  });

export async function refundPackCharge(paymentIntent: string, amountCents: number) {
  await stripe("POST", "refunds", {
    payment_intent: paymentIntent,
    amount: String(amountCents),
  });
}

export type TransferOutcome = { ok: true } | { ok: false; error: string };

async function recordTransferError(sql: Sql, orderId: string, error: string) {
  await sql`update pack_orders set transfer_error = ${error.slice(0, 500)} where id = ${orderId}`;
}

/**
 * Pay the seller's share. The card charge only covers price minus wallet, so
 * a single source_transaction for 90% of the full price is rejected. The
 * charge-sized piece stays on that charge; the wallet-funded piece moves
 * from the platform balance. Failures are stored on the order.
 */
async function executeSellerTransfer(sql: Sql, orderId: string, sellerCents: number): Promise<TransferOutcome> {
  const rows = await sql<{
    seller_id: string;
    price_cents: number;
    wallet_cents: number;
    stripe_charge: string | null;
    stripe_transfer: string | null;
    balance_transfer: string | null;
  }>`
    select seller_id, price_cents, wallet_cents, stripe_charge, stripe_transfer, balance_transfer
    from pack_orders where id = ${orderId}
  `;
  const order = rows[0];
  if (!order?.stripe_charge || sellerCents < 1) return { ok: true };
  const seller = await sql<{ account_id: string }>`
    select account_id from stripe_accounts where user_id = ${order.seller_id}
  `;
  if (!seller[0]?.account_id) {
    const error = "The seller has no Stripe Connect account, so the payout was not sent.";
    await recordTransferError(sql, orderId, error);
    return { ok: false, error };
  }
  const legs = sellerTransferLegs(n(order.price_cents), n(order.wallet_cents), sellerCents);
  let sourceId = order.stripe_transfer;
  let balanceId = order.balance_transfer;
  let moved = 0;
  for (const leg of legs) {
    if (leg.sourceTransaction && sourceId) moved += leg.amountCents;
    if (!leg.sourceTransaction && balanceId) moved += leg.amountCents;
  }
  try {
    for (const leg of legs) {
      if (leg.sourceTransaction && sourceId) continue;
      if (!leg.sourceTransaction && balanceId) continue;
      const params: Record<string, string> = {
        amount: String(leg.amountCents),
        currency: "usd",
        destination: seller[0].account_id,
        transfer_group: orderId,
      };
      if (leg.sourceTransaction) params.source_transaction = order.stripe_charge;
      const transfer = await stripe<{ id: string }>("POST", "transfers", params, {
        idempotencyKey: `transfer:${orderId}:${leg.sourceTransaction ? "source" : "balance"}`,
      });
      if (leg.sourceTransaction) {
        sourceId = transfer.id;
        await sql`update pack_orders set stripe_transfer = ${transfer.id} where id = ${orderId} and stripe_transfer is null`;
      } else {
        balanceId = transfer.id;
        await sql`update pack_orders set balance_transfer = ${transfer.id} where id = ${orderId} and balance_transfer is null`;
      }
      moved += leg.amountCents;
    }
    await sql`update pack_orders set transfer_error = '', seller_cents = ${sellerCents} where id = ${orderId}`;
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Stripe transfer failed.";
    const note = moved > 0 ? `${message} ${moved} cents had already moved.` : message;
    await recordTransferError(sql, orderId, note);
    if (moved > 0) await sql`update pack_orders set seller_cents = ${moved} where id = ${orderId}`;
    return { ok: false, error: note };
  }
}

export async function transferOrderShare(sql: Sql, orderId: string, amountCents: number): Promise<TransferOutcome> {
  return executeSellerTransfer(sql, orderId, amountCents);
}

export async function releasePackFunds(sql: Sql, orderId: string): Promise<TransferOutcome> {
  const rows = await sql<{ price_cents: number; status: string }>`
    select price_cents, status from pack_orders where id = ${orderId}
  `;
  const order = rows[0];
  if (!order) return { ok: true };
  if (order.status === "sellback" || order.status === "cashout" || order.status === "cancelled" || order.status === "refunded") {
    return { ok: true };
  }
  const share = shipPayout(n(order.price_cents));
  const result = await executeSellerTransfer(sql, orderId, share.sellerCents);
  if (result.ok) {
    await sql`
      update pack_orders set platform_fee_cents = ${share.platformCents}
      where id = ${orderId} and transfer_error = ''
    `;
  }
  return result;
}

export async function handleStripeWebhook(raw: string, signature: string | null) {
  verifyStripe(raw, signature);
  const event = JSON.parse(raw) as {
    id?: string;
    type?: string;
    data?: { object?: (Session & Account) | Record<string, unknown> };
  };
  const sql = await getSql();
  if (event.id) {
    const claimed = await sql<{ id: string }>`
      insert into webhook_events (id, provider) values (${event.id}, 'stripe')
      on conflict (id) do nothing
      returning id
    `;
    if (!claimed[0]) return;
  }
  try {
  const object = event.data?.object;
  if (event.type === "checkout.session.expired" && object && "id" in object) {
    const session = object as Session;
    const orderId = session.metadata?.order_id || "";
    if (orderId && session.metadata?.kind === "pack") await abandonPackCheckout(sql, orderId);
    if (orderId && session.metadata?.kind === "card") await abandonCardCheckout(sql, orderId);
  }
  if (event.type === "checkout.session.completed" && object && "id" in object) {
    const session = object as Session & { amount_total?: number };
    if (session.metadata?.kind === "deposit" && session.id) {
      const userId = session.metadata.user_id || session.client_reference_id || "";
      const amount = typeof session.amount_total === "number" ? session.amount_total : 0;
      if (userId && amount > 0) {
        await creditWallet(sql, userId, amount, "deposit", session.id, "Card deposit");
        const pi = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || "";
        await rememberCharge(sql, {
          chargeId: "",
          paymentIntent: pi,
          userId,
          kind: "deposit",
          refId: session.id,
          amountCents: amount,
        });
      }
    } else if (session.metadata?.kind === "card" && session.id) {
      const full = await stripe<Session>("GET", `checkout/sessions/${session.id}`, { "expand[]": "payment_intent" });
      await applyCardCheckout(sql, full);
    } else if (session.metadata?.kind === "pack" && session.id) {
      const full = await stripe<Session>("GET", `checkout/sessions/${session.id}`, { "expand[]": "payment_intent" });
      await applyCheckoutSession(sql, full);
    } else {
      await applyProCheckout(sql, session);
    }
  }
  if (
    (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") &&
    object
  ) {
    await applySubscription(sql, event.type, object as { id?: string; status?: string; customer?: string; metadata?: { user_id?: string } });
  }
  if (event.type === "invoice.paid" && object) {
    const invoice = object as { id?: string; amount_paid?: number };
    const paid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;
    if (invoice.id && paid > 0) await recordSubscription(sql, "subscription_stripe", invoice.id, paid);
  }
  if (event.type === "invoice.payment_failed" && object) {
    await applyInvoiceFailed(sql, object as { customer?: string; subscription?: string });
  }
  if (event.type === "charge.dispute.created" && object) {
    await freezeDisputedCharge(sql, object as { id?: string; charge?: unknown; payment_intent?: unknown; amount?: number });
  }
  if (event.type === "charge.dispute.closed" && object) {
    await closeDisputedCharge(sql, object as { id?: string; status?: string; charge?: unknown; payment_intent?: unknown });
  }
  if (event.type === "account.updated" && object && "id" in object && object.id) {
    const account = object as Account;
    await sql`
      update stripe_accounts
      set charges_enabled = ${Boolean(account.charges_enabled)},
          payouts_enabled = ${Boolean(account.payouts_enabled)},
          details_submitted = ${Boolean(account.details_submitted)},
          updated_at = now()
      where account_id = ${account.id}
    `;
  }
  } catch (error) {
    if (event.id) await sql`delete from webhook_events where id = ${event.id}`;
    throw error;
  }
}

