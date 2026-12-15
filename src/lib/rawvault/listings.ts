import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { queueEarning, refundCheckoutWallet, releaseEarning, spendWallet } from "@/lib/rawvault/balances";
import { abandonCardCheckout, checkoutExpiresAt } from "@/lib/rawvault/checkout-hold";
import { cardSalePayout, CARD_SHIP_DAYS, listingBlock, lockBadge, type SaleFacts } from "@/lib/rawvault/deal-math";
import { rememberCharge } from "@/lib/rawvault/disputes";
import { clip, dollarsToCents, money } from "@/lib/rawvault/format";
import { queuePlatformFee, releasePlatformFee } from "@/lib/rawvault/platform-revenue";
import { stripe, stripeOn } from "@/lib/rawvault/stripe";
import type { ApiFail } from "@/lib/rawvault/types";

function fail(error: string): ApiFail {
  return { ok: false, error };
}

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function text(v: unknown) {
  return typeof v === "string" ? v : "";
}

function asRecord(v: unknown): Record<string, unknown> {
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function factsFor(card: { market_source: string | null; raw_cents: number; market: unknown; identity: unknown }): SaleFacts {
  const market = asRecord(card.market);
  const identity = asRecord(card.identity);
  const catalog = asRecord(identity.catalog);
  const confidence =
    catalog.confidence === "high" || catalog.confidence === "medium" || catalog.confidence === "low" ? catalog.confidence : null;
  const sold = card.market_source === "sourced" && Number(market.compCount) > 0;
  const top = Number(market.high);
  const topSoldCents = sold && Number.isFinite(top) && top > 0 ? Math.round(top) : 0;
  const avg = Number(market.avg);
  return {
    confirmed: identity.confirmed === true,
    confidence,
    soldCount: sold ? Math.max(1, Number(market.compCount) || 1) : 0,
    topSoldCents,
    avgSoldCents: Number.isFinite(avg) && avg > 0 ? Math.round(avg) : topSoldCents,
  };
}

export type ListingCard = {
  id: string;
  title: string;
  priceCents: number;
  sellerName: string;
  image: string | null;
  year: string;
  setName: string;
  player: string;
  cardNumber: string;
};

export const searchListings = createServerFn({ method: "POST" })
  .validator((input: unknown) => clip(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ data: q }): Promise<ListingCard[]> => {
    const sql = await getSql();
    const like = `%${q.replace(/[%_]/g, "")}%`;
    const rows = await sql<{
      id: string;
      title: string;
      price_cents: number;
      seller_name: string | null;
      image: string | null;
      year: string | null;
      set_name: string | null;
      player: string | null;
      card_number: string | null;
    }>`
      select l.id, l.title, l.price_cents, u.name as seller_name, v.image, v.year, v.set_name, v.player, v.card_number
      from card_listings l
      join vault_cards v on v.id = l.vault_card_id
      join "user" u on u.id = l.seller_id
      where l.status = 'open'
        and (${q} = '' or l.title ilike ${like} or v.player ilike ${like} or v.set_name ilike ${like}
             or v.year ilike ${like} or v.card_number ilike ${like})
      order by l.created_at desc
      limit 48
    `;
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      priceCents: n(row.price_cents),
      sellerName: row.seller_name || "Seller",
      image: row.image,
      year: text(row.year),
      setName: text(row.set_name),
      player: text(row.player),
      cardNumber: text(row.card_number),
    }));
  });

export type ListingDetail = ListingCard & {
  status: string;
  sellerId: string;
  vaultCardId: string;
  topSoldCents: number;
  isSeller: boolean;
  orderId: string | null;
  blurb: string;
};

export const getListing = createServerFn({ method: "POST" })
  .validator((input: unknown) => clip(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; listing: ListingDetail } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title: string;
      price_cents: number;
      status: string;
      seller_id: string;
      vault_card_id: string;
      seller_name: string | null;
      image: string | null;
      year: string | null;
      set_name: string | null;
      player: string | null;
      card_number: string | null;
      market_source: string | null;
      raw_cents: number;
      market: unknown;
      identity: unknown;
    }>`
      select l.id, l.title, l.price_cents, l.status, l.seller_id, l.vault_card_id, u.name as seller_name,
             v.image, v.year, v.set_name, v.player, v.card_number, v.market_source, v.raw_cents, v.market, v.identity
      from card_listings l
      join vault_cards v on v.id = l.vault_card_id
      join "user" u on u.id = l.seller_id
      where l.id = ${id}
    `;
    const row = rows[0];
    if (!row) return fail("That listing is gone.");
    const mine = await sql<{ id: string }>`
      select id from card_orders
      where listing_id = ${id} and buyer_id = ${context.userId} and status in ('committed', 'paid', 'shipped')
      order by created_at desc limit 1
    `;
    const facts = factsFor(row);
    return {
      ok: true,
      listing: {
        id: row.id,
        title: row.title,
        priceCents: n(row.price_cents),
        status: row.status,
        sellerId: row.seller_id,
        sellerName: row.seller_name || "Seller",
        vaultCardId: row.vault_card_id,
        image: row.image,
        year: text(row.year),
        setName: text(row.set_name),
        player: text(row.player),
        cardNumber: text(row.card_number),
        topSoldCents: facts.topSoldCents,
        isSeller: row.seller_id === context.userId,
        orderId: mine[0]?.id ?? null,
        blurb: [text(row.year), text(row.set_name), text(row.card_number)].filter(Boolean).join(" · "),
      },
    };
  });

export const quoteListing = createServerFn({ method: "POST" })
  .validator((input: unknown) => clip(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: vaultCardId }): Promise<{ ok: true; title: string; topSoldCents: number; image: string | null } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ title: string; image: string | null; market_source: string | null; raw_cents: number; market: unknown; identity: unknown }>`
      select title, image, market_source, raw_cents, market, identity from vault_cards
      where id = ${vaultCardId} and user_id = ${context.userId}
    `;
    const row = rows[0];
    if (!row) return fail("That card is not in your vault.");
    const facts = factsFor(row);
    const block = listingBlock(facts, facts.topSoldCents || 1);
    if (block && block !== "Price is above the top sold raw price.") return fail(block);
    if (facts.topSoldCents <= 0) return fail("Needs verified price to pack");
    return { ok: true, title: row.title, topSoldCents: facts.topSoldCents, image: row.image };
  });

export const listCard = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    return { vaultCardId: clip(row.vaultCardId, 80), price: clip(row.price, 16) };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; id: string } | ApiFail> => {
    const price = dollarsToCents(data.price);
    if (price == null || price < 100) return fail("Set a price of at least $1.");
    const sql = await getSql();
    const seller = await sql<{ charges_enabled: boolean }>`
      select charges_enabled from stripe_accounts where user_id = ${context.userId}
    `;
    const enabled = seller[0]?.charges_enabled === true || seller[0]?.charges_enabled === ("t" as unknown);
    if (!enabled) return fail("Finish Stripe Connect before you list a card.");
    const cards = await sql<{
      id: string;
      title: string;
      market_source: string | null;
      raw_cents: number;
      market: unknown;
      identity: unknown;
    }>`
      select id, title, market_source, raw_cents, market, identity from vault_cards
      where id = ${data.vaultCardId} and user_id = ${context.userId}
    `;
    const card = cards[0];
    if (!card) return fail("That card is not in your vault.");
    const locked = await sql<{ vault_card_id: string }>`
      select vault_card_id from card_locks where vault_card_id = ${card.id}
    `;
    if (locked[0]) return fail("This card is already in a pack, listed, or waiting on a shipment.");
    const block = listingBlock(factsFor(card), price);
    if (block) return fail(block);
    const id = crypto.randomUUID();
    try {
      await sql`
        insert into card_listings (id, seller_id, vault_card_id, price_cents, title, status)
        values (${id}, ${context.userId}, ${card.id}, ${price}, ${card.title}, 'open')
      `;
      await sql`
        insert into card_locks (vault_card_id, user_id, reason, ref_id, label)
        values (${card.id}, ${context.userId}, 'listing', ${id}, ${lockBadge("listing")})
      `;
    } catch {
      await sql`delete from card_listings where id = ${id}`;
      return fail("This card is already in a pack, listed, or waiting on a shipment.");
    }
    return { ok: true, id };
  });

export const delistCard = createServerFn({ method: "POST" })
  .validator((input: unknown) => clip(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ vault_card_id: string }>`
      update card_listings set status = 'closed'
      where id = ${id} and seller_id = ${context.userId} and status = 'open'
      returning vault_card_id
    `;
    if (!rows[0]) return fail("Only an open listing can come down, and only by the seller.");
    await sql`delete from card_locks where vault_card_id = ${rows[0].vault_card_id} and reason = 'listing' and ref_id = ${id}`;
    return { ok: true };
  });

async function markCardPaid(sql: Sql, orderId: string, sessionId: string, paymentIntent: string, charge: string) {
  const orders = await sql<{
    id: string;
    listing_id: string;
    vault_card_id: string;
    buyer_id: string;
    seller_id: string;
    price_cents: number;
    status: string;
    title: string;
  }>`
    select id, listing_id, vault_card_id, buyer_id, seller_id, price_cents, status, title
    from card_orders where id = ${orderId}
  `;
  const order = orders[0];
  if (!order || order.status !== "committed") return;
  const cards = await sql<{ custody_user_id: string | null }>`
    select custody_user_id from vault_cards where id = ${order.vault_card_id}
  `;
  const shipper = cards[0]?.custody_user_id || order.seller_id;
  const share = cardSalePayout(n(order.price_cents));
  const paid = await sql<{ id: string }>`
    update card_orders
    set status = 'paid', stripe_session = ${sessionId}, stripe_payment = ${paymentIntent}, stripe_charge = ${charge},
        shipper_id = ${shipper}, ship_deadline = now() + (${CARD_SHIP_DAYS} || ' days')::interval
    where id = ${orderId} and status = 'committed'
    returning id
  `;
  if (!paid[0]) return;
  await sql`update card_listings set status = 'sold' where id = ${order.listing_id}`;
  await sql`
    update vault_cards
    set user_id = ${order.buyer_id},
        custody_user_id = coalesce(custody_user_id, ${order.seller_id}),
        updated_at = now()
    where id = ${order.vault_card_id}
  `;
  await sql`
    update card_locks
    set user_id = ${order.buyer_id}, reason = 'shipment', ref_id = ${orderId}, label = ${lockBadge("shipment")}
    where vault_card_id = ${order.vault_card_id}
  `;
  await queueEarning(sql, order.seller_id, share.sellerCents, orderId, "Card sale, pending shipment");
  await queuePlatformFee(sql, orderId, share.platformCents, "sale_fee");
  if (charge || paymentIntent) {
    await rememberCharge(sql, {
      chargeId: charge,
      paymentIntent,
      userId: order.buyer_id,
      kind: "card",
      refId: orderId,
      amountCents: n(order.price_cents),
    });
  }
}

export async function applyCardCheckout(
  sql: Sql,
  session: {
    id?: string;
    payment_status?: string;
    status?: string;
    payment_intent?: string | { id?: string; latest_charge?: string | { id: string } } | null;
    metadata?: { order_id?: string };
  },
) {
  const paid = session.payment_status === "paid" || session.status === "complete";
  if (!paid || !session.metadata?.order_id) return;
  const pi = session.payment_intent;
  const paymentIntent = !pi ? "" : typeof pi === "string" ? pi : pi.id || "";
  let charge = "";
  if (pi && typeof pi !== "string" && pi.latest_charge) {
    charge = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge.id;
  }
  if (paymentIntent && !charge) {
    const intent = await stripe<{ latest_charge?: string | { id: string } }>("GET", `payment_intents/${paymentIntent}`);
    const latest = intent.latest_charge;
    charge = !latest ? "" : typeof latest === "string" ? latest : latest.id;
  }
  await markCardPaid(sql, session.metadata.order_id, session.id || "", paymentIntent, charge);
}

export const startCardPay = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    return { listingId: clip(row.listingId, 80), origin: clip(row.origin, 200) };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; url: string } | ApiFail> => {
    let origin: URL;
    try {
      origin = new URL(data.origin);
    } catch {
      return fail("Checkout could not read this site.");
    }
    const sql = await getSql();
    const listings = await sql<{ id: string; seller_id: string; vault_card_id: string; price_cents: number; title: string; status: string }>`
      select id, seller_id, vault_card_id, price_cents, title, status from card_listings where id = ${data.listingId}
    `;
    const listing = listings[0];
    if (!listing || listing.seller_id === context.userId) return fail("Pick someone else’s listing.");
    const existing = await sql<{ id: string; status: string }>`
      select id, status from card_orders
      where listing_id = ${listing.id} and buyer_id = ${context.userId} and status in ('committed', 'paid', 'shipped')
      order by created_at desc limit 1
    `;
    if (existing[0]?.status === "paid" || existing[0]?.status === "shipped") {
      return { ok: true, url: `${origin.origin}/sales/${existing[0].id}` };
    }
    let orderId = existing[0]?.id || "";
    if (orderId && stripeOn()) {
      const open = await sql<{ stripe_session: string | null }>`
        select stripe_session from card_orders where id = ${orderId} and status = 'committed'
      `;
      const sessionId = open[0]?.stripe_session;
      if (sessionId?.startsWith("cs_")) {
        const existingSession = await stripe<{
          url?: string;
          status?: string;
          payment_status?: string;
          id?: string;
          payment_intent?: string | { id?: string; latest_charge?: string | { id: string } } | null;
          metadata?: { order_id?: string; kind?: string };
        }>("GET", `checkout/sessions/${sessionId}`);
        if (existingSession.status === "open" && existingSession.url) return { ok: true, url: existingSession.url };
        if (existingSession.status === "complete" || existingSession.payment_status === "paid") {
          await applyCardCheckout(sql, existingSession);
          return { ok: true, url: `${origin.origin}/sales/${orderId}` };
        }
        if (existingSession.status === "expired") {
          await abandonCardCheckout(sql, orderId);
          return fail("Checkout expired. The wallet hold was returned. Start the purchase again.");
        }
      }
    }
    if (!orderId) {
      const purse = await sql<{ balance_cents: number; frozen_cents: number }>`
        select balance_cents, frozen_cents from wallets where user_id = ${context.userId}
      `;
      const spendable = Math.max(0, n(purse[0]?.balance_cents) - n(purse[0]?.frozen_cents));
      if (spendable < n(listing.price_cents) && !stripeOn()) {
        return fail("Card pay needs STRIPE_SECRET_KEY. Wallet balance did not cover this card.");
      }
      if (listing.status !== "open") return fail("That card is already spoken for.");
      const held = await sql<{ id: string }>`
        update card_listings set status = 'held' where id = ${listing.id} and status = 'open' returning id
      `;
      if (!held[0]) return fail("That card is already spoken for.");
      orderId = crypto.randomUUID();
      await sql`
        insert into card_orders (id, listing_id, vault_card_id, buyer_id, seller_id, price_cents, status, title)
        values (${orderId}, ${listing.id}, ${listing.vault_card_id}, ${context.userId}, ${listing.seller_id}, ${listing.price_cents}, 'committed', ${listing.title})
      `;
    }
    const price = n(listing.price_cents);
    const wallet = await spendWallet(sql, context.userId, price, orderId);
    await sql`update card_orders set wallet_cents = ${wallet} where id = ${orderId}`;
    const due = price - wallet;
    if (due <= 0) {
      await markCardPaid(sql, orderId, "", "", "");
      return { ok: true, url: `${origin.origin}/sales/${orderId}` };
    }
    if (!stripeOn()) return fail("The rest of this price needs STRIPE_SECRET_KEY.");
    const success = `${origin.origin}/sales/${orderId}?session_id={CHECKOUT_SESSION_ID}`;
    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("cancel_url", `${origin.origin}/listings/${listing.id}`);
    params.set("client_reference_id", context.userId);
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][unit_amount]", String(due));
    params.set("line_items[0][price_data][product_data][name]", listing.title.slice(0, 80) || "Card");
    params.set("payment_intent_data[transfer_group]", orderId);
    params.set("expires_at", String(checkoutExpiresAt()));
    params.set("metadata[kind]", "card");
    params.set("metadata[order_id]", orderId);
    params.set("metadata[seller_id]", listing.seller_id);
    params.set("metadata[user_id]", context.userId);
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    let res: Response;
    try {
      res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: `${params.toString()}&success_url=${encodeURIComponent(success).replace("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}")}`,
      });
    } catch (error) {
      await refundCheckoutWallet(sql, context.userId, wallet, orderId);
      await sql`update card_orders set wallet_cents = 0 where id = ${orderId}`;
      return fail(error instanceof Error ? error.message : "Stripe did not open checkout.");
    }
    const json = (await res.json()) as { id?: string; url?: string; error?: { message?: string } };
    if (!res.ok || !json.url || !json.id) {
      await refundCheckoutWallet(sql, context.userId, wallet, orderId);
      await sql`update card_orders set wallet_cents = 0 where id = ${orderId}`;
      return fail(json.error?.message || "Stripe did not return a checkout link.");
    }
    await sql`update card_orders set stripe_session = ${json.id} where id = ${orderId}`;
    return { ok: true, url: json.url };
  });

export const confirmCardPay = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw new Error("Missing checkout session.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: sessionId }): Promise<{ ok: true } | ApiFail> => {
    if (!stripeOn()) return fail("Stripe is not configured.");
    const session = await stripe<{
      id?: string;
      payment_status?: string;
      status?: string;
      client_reference_id?: string | null;
      metadata?: { user_id?: string; order_id?: string; kind?: string };
      payment_intent?: string | { id?: string; latest_charge?: string | { id: string } };
    }>("GET", `checkout/sessions/${sessionId}`, { "expand[]": "payment_intent" });
    if (session.metadata?.user_id !== context.userId && session.client_reference_id !== context.userId) {
      return fail("That checkout is not yours.");
    }
    const sql = await getSql();
    await applyCardCheckout(sql, session);
    return { ok: true };
  });

export const cancelCardHold = createServerFn({ method: "POST" })
  .validator((input: unknown) => clip(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: orderId }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ listing_id: string; wallet_cents: number }>`
      select listing_id, wallet_cents from card_orders
      where id = ${orderId} and buyer_id = ${context.userId} and status = 'committed'
    `;
    const row = rows[0];
    if (!row) return fail("That checkout is no longer open.");
    await abandonCardCheckout(sql, orderId);
    return { ok: true };
  });

export type CardSale = {
  id: string;
  title: string;
  priceCents: number;
  status: string;
  role: "buyer" | "shipper" | "seller";
  carrier: string;
  tracking: string;
  shipper: boolean;
};

export const getCardSale = createServerFn({ method: "POST" })
  .validator((input: unknown) => clip(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; sale: CardSale } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      title: string;
      price_cents: number;
      status: string;
      buyer_id: string;
      seller_id: string;
      shipper_id: string;
      carrier: string;
      tracking: string;
    }>`
      select id, title, price_cents, status, buyer_id, seller_id, shipper_id, carrier, tracking
      from card_orders where id = ${id}
    `;
    const row = rows[0];
    if (!row) return fail("That sale is not here.");
    const shipper = row.shipper_id || row.seller_id;
    if (row.buyer_id !== context.userId && row.seller_id !== context.userId && shipper !== context.userId) {
      return fail("That sale is not yours.");
    }
    const role = row.buyer_id === context.userId ? "buyer" : shipper === context.userId ? "shipper" : "seller";
    return {
      ok: true,
      sale: {
        id: row.id,
        title: row.title,
        priceCents: n(row.price_cents),
        status: row.status,
        role,
        carrier: row.carrier,
        tracking: row.tracking,
        shipper: shipper === context.userId,
      },
    };
  });

export const markCardShipped = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    return { orderId: clip(row.orderId, 80), carrier: clip(row.carrier, 40), tracking: clip(row.tracking, 80) };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true } | ApiFail> => {
    if (data.carrier.length < 2) return fail("Name the carrier.");
    if (data.tracking.length < 4) return fail("Add a tracking number.");
    const sql = await getSql();
    const rows = await sql<{ seller_id: string; price_cents: number; shipper_id: string }>`
      update card_orders
      set status = 'shipped', carrier = ${data.carrier}, tracking = ${data.tracking}
      where id = ${data.orderId} and status = 'paid'
        and (shipper_id = ${context.userId} or (shipper_id = '' and seller_id = ${context.userId}))
      returning seller_id, price_cents, shipper_id
    `;
    if (!rows[0]) return fail("Ship it after the sale, and only if you hold the card.");
    const share = cardSalePayout(n(rows[0].price_cents));
    await releaseEarning(sql, rows[0].seller_id, share.sellerCents, data.orderId, "Shipped with tracking");
    await releasePlatformFee(sql, data.orderId, "sale_fee");
    await sql`
      delete from card_locks where ref_id = ${data.orderId} and reason = 'shipment'
    `;
    return { ok: true };
  });

export function cardPayNote(priceCents: number, walletCents: number) {
  const due = Math.max(0, priceCents - walletCents);
  if (due <= 0) return `${money(priceCents)} paid from the wallet.`;
  if (walletCents > 0) return `${money(walletCents)} from the wallet. ${money(due)} left on the card.`;
  return `${money(priceCents)} on the card. Wallet balance is used first when you have it.`;
}
