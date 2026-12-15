import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { releasePackFunds } from "@/lib/rawvault/connect";
import { creditWallet, releaseEarning, restoreWallet, spendWallet, voidPendingEarning } from "@/lib/rawvault/balances";
import { recomputePlan } from "@/lib/rawvault/entitlements";
import {
  PACK_CHOICE_DAYS,
  PACK_MAX_CARDS,
  PACK_MIN_VALUE_RATIO,
  returnCreditSplit,
  lockBadge,
  lockConflict,
  redactPackForBuyer,
  packOfferBlock,
  packSizeError,
  packValueCheck,
  packValueFloor,
  shipPayout,
  sourcedCardCents,
  type PackOffer,
} from "@/lib/rawvault/deal-math";
import { clip, dollarsToCents, money } from "@/lib/rawvault/format";
import { grantCreator, isVerifiedCreator } from "@/lib/rawvault/creator";
import { recordReturnFee, releasePlatformFee, settleShipFee, voidPlatformFee } from "@/lib/rawvault/platform-revenue";
import { housePayoutLabel } from "@/lib/rawvault/payout-note";
import { packCap } from "@/lib/rawvault/limits";
import type { ApiFail } from "@/lib/rawvault/types";

export type Tier = "base" | "insert" | "chase";

export type SealCard = {
  id: string;
  title: string;
  player: string;
  year: string;
  setName: string;
  cardNumber: string;
  parallel: string;
  valueCents: number;
  sourcedCents: number;
  topCents: number;
  image: string | null;
};

export type SealSheet = {
  cards: SealCard[];
  makerName: string;
  shipFrom: string;
  openCount: number;
  openCap: number;
  pro: boolean;
};

export type PackFace = {
  title: string;
  player: string;
  year: string;
  setName: string;
  cardNumber: string;
  parallel: string;
  image: string | null;
};

export type RipCard = PackFace & {
  id: string;
  vaultCardId: string;
  tier: Tier;
  valueCents: number;
};

type PackCard = {
  id: string;
  title: string;
  tier: Tier;
  windowed: boolean;
  valueCents: number;
};

export type PackDetail = {
  id: string;
  title: string;
  blurb: string;
  priceCents: number;
  makerName: string;
  shipFrom: string;
  shipNote: string;
  payNote: string;
  status: string;
  cardCount: number;
  chase: number;
  insert: number;
  base: number;
  window: PackFace | null;
  role: "maker" | "buyer" | "visitor";
  orderId: string | null;
  bookCents: number | null;
  floorCents: number;
  cards: PackCard[] | null;
};

export type FloorPack = {
  id: string;
  title: string;
  makerName: string;
  shipFrom: string;
  priceCents: number;
  cardCount: number;
  chase: number;
  insert: number;
  base: number;
  status: string;
  orderStatus: string | null;
  floorCents: number;
};

export type FloorDeal = {
  id: string;
  title: string;
  status: string;
  priceCents: number;
  role: "buyer" | "seller";
  who: string;
};

export type FloorData = {
  floor: FloorPack[];
  listings: FloorPack[];
  deals: FloorDeal[];
};

export type DealMessage = { id: string; body: string; mine: boolean };

export type DealView = {
  id: string;
  title: string;
  status: string;
  priceCents: number;
  role: "buyer" | "seller";
  buyerName: string;
  sellerName: string;
  payNote: string;
  shipFrom: string;
  shipNote: string;
  carrier: string;
  tracking: string;
  shipUpdate: string;
  refundCents: number | null;
  houseCents: number | null;
  housePayout: string;
  refundSent: boolean;
  housePaid: boolean;
  cardPaid: boolean;
  transferError: string;
  ripped: RipCard[] | null;
  checklist: RipCard[] | null;
  messages: DealMessage[];
};

const LABELS: Record<string, string> = {
  open: "For sale",
  held: "Committed",
  committed: "Waiting on payment",
  paid: "Paid — rip it",
  ripped: "Ripped",
  shipped: "Shipped",
  received: "Received",
  sellback: "Cashed out",
  cashout: "Cashed out",
  ship: "Shipping",
  disputed: "Disputed",
  refunded: "Refunded",
  cancelled: "Cancelled",
};

export function dealLabel(status: string) {
  return LABELS[status] ?? status;
}

export function mixLine(chase: number, insert: number, base: number) {
  const bits: string[] = [];
  if (chase) bits.push(chase === 1 ? "1 chase" : `${chase} chase`);
  if (insert) bits.push(insert === 1 ? "1 insert" : `${insert} insert`);
  if (base) bits.push(base === 1 ? "1 base" : `${base} base`);
  return bits.join(" · ") || "No mix listed";
}

function fail(error: string): ApiFail {
  return { ok: false, error };
}

function n(v: unknown) {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function flag(v: unknown) {
  return v === true || v === "t" || v === "true";
}

function text(v: unknown) {
  return typeof v === "string" ? v : "";
}

function line(v: unknown, max: number) {
  return clip(v, max);
}

function asTier(v: unknown): Tier {
  return v === "chase" || v === "insert" ? v : "base";
}

function imageOf(v: unknown) {
  return typeof v === "string" && v.startsWith("data:image/") ? v : null;
}

function sellSplit(priceCents: number) {
  const split = returnCreditSplit(priceCents);
  return { houseCents: split.platformCents, refundCents: split.creditCents, sellerCents: split.sellerCents };
}

function shuffle<T>(items: T[]) {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const swap = next[i];
    next[i] = next[j];
    next[j] = swap;
  }
  return next;
}

async function planOf(sql: Sql, userId: string) {
  await grantCreator(sql, userId);
  const flags = await recomputePlan(sql, userId);
  return flags.plan === "creator" ? "creator" : flags.plan === "pro" ? "pro" : "free";
}

async function houseNote(sql: Sql) {
  const rows = await sql<{ payout_note: string }>`select payout_note from house_desk where id = 'house'`;
  const note = rows[0]?.payout_note?.trim();
  return note || housePayoutLabel();
}

type CardRow = {
  id: string;
  title: string;
  player: string | null;
  year: string | null;
  set_name: string | null;
  card_number: string | null;
  parallel: string | null;
  tier: string;
  value_cents: number;
  windowed?: boolean;
  image?: string | null;
  scan_id?: string | null;
  vault_card_id?: string | null;
};

function toRip(row: CardRow): RipCard {
  return {
    id: row.id,
    vaultCardId: row.vault_card_id ?? "",
    title: row.title,
    player: text(row.player),
    year: text(row.year),
    setName: text(row.set_name),
    cardNumber: text(row.card_number),
    parallel: text(row.parallel),
    tier: asTier(row.tier),
    valueCents: n(row.value_cents),
    image: imageOf(row.image),
  };
}

export const getSealSheet = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<SealSheet> => {
    const sql = await getSql();
    const plan = await planOf(sql, context.userId);
    const pro = plan !== "free";
    const profile = await sql<{ maker_name: string; ship_from: string }>`
      select maker_name, ship_from from pack_profiles where user_id = ${context.userId}
    `;
    const open = await sql<{ n: number }>`
      select count(*)::int as n from packs where maker_id = ${context.userId} and status = 'open'
    `;
    const cards = await sql<CardRow & { active_cents: number; raw_cents: number; market_source: string | null; market: unknown }>`
      select v.id, v.title, v.player, v.year, v.set_name, v.card_number, v.parallel, v.image,
             v.active_cents, v.raw_cents, v.market_source, v.market
      from vault_cards v
      where v.user_id = ${context.userId}
        and not exists (
          select 1 from card_locks l where l.vault_card_id = v.id
        )
        and not exists (
          select 1 from pack_cards c
          join packs p on p.id = c.pack_id
          where c.vault_card_id = v.id and p.status in ('open', 'held', 'paid')
        )
      order by v.created_at desc
      limit 80
    `;
    return {
      pro,
      openCap: packCap(plan),
      openCount: n(open[0]?.n),
      makerName: profile[0]?.maker_name ?? "",
      shipFrom: profile[0]?.ship_from ?? "",
      cards: cards.map((card) => {
        const sourced = sourcedCardCents(card.market_source, card.raw_cents);
        const market = asRecord(card.market);
        const top = Number(market.high);
        const topCents = card.market_source === "sourced" && Number.isFinite(top) && top > 0 ? Math.round(top) : sourced;
        return {
          id: card.id,
          title: card.title,
          player: text(card.player),
          year: text(card.year),
          setName: text(card.set_name),
          cardNumber: text(card.card_number),
          parallel: text(card.parallel),
          valueCents: sourced,
          sourcedCents: sourced,
          topCents,
          image: imageOf(card.image),
        };
      }),
    };
  });

type SealInput = {
  title: string;
  blurb: string;
  price: string;
  makerName: string;
  shipFrom: string;
  shipNote: string;
  payNote: string;
  cards: { vaultCardId: string; tier: Tier; windowed: boolean; listed: string }[];
};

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

function offerFor(
  card: { market_source: string | null; raw_cents: number; market: unknown; identity: unknown },
  listedCents: number,
): PackOffer {
  const market = asRecord(card.market);
  const identity = asRecord(card.identity);
  const catalog = asRecord(identity.catalog);
  const confidence =
    catalog.confidence === "high" || catalog.confidence === "medium" || catalog.confidence === "low"
      ? catalog.confidence
      : null;
  const sold = card.market_source === "sourced" && Number(market.compCount) > 0;
  const top = Number(market.high);
  const verifiedTop = sold && Number.isFinite(top) && top > 0 ? Math.round(top) : sourcedCardCents(card.market_source, card.raw_cents);
  return {
    confirmed: identity.confirmed === true,
    confidence,
    soldCount: sold ? Math.max(1, Number(market.compCount) || 1) : 0,
    topSoldCents: sold ? verifiedTop : 0,
    listedCents,
  };
}

function parseSeal(input: unknown): SealInput {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const cards = Array.isArray(row.cards) ? row.cards : [];
  return {
    title: line(row.title, 80),
    blurb: line(row.blurb, 280),
    price: line(row.price, 16),
    makerName: line(row.makerName, 40),
    shipFrom: line(row.shipFrom, 60),
    shipNote: line(row.shipNote, 160),
    payNote: line(row.payNote, 240),
    cards: cards.slice(0, PACK_MAX_CARDS).map((item) => {
      const card = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      return {
        vaultCardId: line(card.vaultCardId, 80),
        tier: asTier(card.tier),
        windowed: card.windowed === true,
        listed: line(card.listed, 16),
      };
    }),
  };
}

export const createPack = createServerFn({ method: "POST" })
  .validator(parseSeal)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; id: string } | ApiFail> => {
    if (data.title.length < 2) return fail("Name the pack.");
    if (data.makerName.length < 2) return fail("Put a name on the pack.");
    if (data.shipFrom.length < 2) return fail("Say the city you ship from.");
    if (data.shipNote.length < 4) return fail("Say how you ship. You buy the label.");
    const sizeError = packSizeError(data.cards.length);
    if (sizeError) return fail(sizeError);
    const price = dollarsToCents(data.price);
    if (price == null || price < 100) return fail("Set a price of at least $1.");
    const ids = data.cards.map((card) => card.vaultCardId);
    if (new Set(ids).size !== ids.length) return fail("A card is in the pack twice.");
    const sql = await getSql();
    const plan = await planOf(sql, context.userId);
    const open = await sql<{ n: number }>`
      select count(*)::int as n from packs where maker_id = ${context.userId} and status = 'open'
    `;
    if (n(open[0]?.n) >= packCap(plan)) return fail("The floor is full for this plan.");
    const owned = await sql<CardRow & { active_cents: number; raw_cents: number; market_source: string | null; market: unknown; identity: unknown; scan_id: string | null; user_id: string }>`
      select id, user_id, scan_id, title, player, year, set_name, card_number, parallel, category, sport, image,
             active_cents, raw_cents, market_source, market, identity
      from vault_cards
      where user_id = ${context.userId} and id = any(${ids})
    `;
    if (owned.length !== ids.length) return fail("Every card has to be in your vault.");
    const locks = await sql<{ vault_card_id: string; reason: string }>`
      select vault_card_id, reason from card_locks where vault_card_id = any(${ids})
    `;
    if (locks[0]) return fail(lockConflict({ reason: locks[0].reason }) ?? "One of those cards is locked.");
    const connect = await sql<{ charges_enabled: boolean }>`
      select charges_enabled from stripe_accounts where user_id = ${context.userId}
    `;
    if (!flag(connect[0]?.charges_enabled)) return fail("Connect Stripe before you list a pack. Buyers pay in the app.");
    const facts = data.cards.map((pick) => {
      const card = byId.get(pick.vaultCardId);
      const listed = dollarsToCents(pick.listed);
      if (!card || listed == null) {
        return { confirmed: false, confidence: null, soldCount: 0, topSoldCents: 0, listedCents: 0 };
      }
      return offerFor(card, listed);
    });
    const blocked = packOfferBlock(facts, price);
    if (blocked) return fail(blocked);
    const byId = new Map(owned.map((card) => [card.id, card]));
    const packId = crypto.randomUUID();
    let windows = 0;
    await sql`
      insert into pack_profiles (user_id, maker_name, ship_from)
      values (${context.userId}, ${data.makerName}, ${data.shipFrom})
      on conflict (user_id) do update set maker_name = excluded.maker_name, ship_from = excluded.ship_from
    `;
    await sql`
      insert into packs (id, maker_id, maker_name, title, blurb, price_cents, ship_from, ship_note, pay_note, status)
      values (
        ${packId}, ${context.userId}, ${data.makerName}, ${data.title}, ${data.blurb},
        ${price}, ${data.shipFrom}, ${data.shipNote}, ${data.payNote}, 'open'
      )
    `;
    for (let i = 0; i < data.cards.length; i += 1) {
      const pick = data.cards[i];
      const card = byId.get(pick.vaultCardId);
      if (!card) continue;
      const windowed = pick.windowed && windows === 0;
      if (windowed) windows += 1;
      await sql`
        insert into pack_cards (
          id, pack_id, scan_id, vault_card_id, title, player, year, set_name, card_number, parallel,
          category, sport, tier, value_cents, windowed, sort_order
        ) values (
          ${crypto.randomUUID()}, ${packId}, ${card.scan_id}, ${card.id}, ${card.title}, ${text(card.player)},
          ${text(card.year)}, ${text(card.set_name)}, ${text(card.card_number)}, ${text(card.parallel)},
          ${text((card as { category?: string }).category)}, ${text((card as { sport?: string }).sport)},
          ${pick.tier}, ${dollarsToCents(pick.listed) ?? 0}, ${windowed}, ${i}
        )
      `;
      await sql`
        insert into card_locks (vault_card_id, user_id, reason, ref_id, label)
        values (${card.id}, ${context.userId}, 'pack', ${packId}, ${lockBadge("pack", data.title)})
      `;
    }
    return { ok: true, id: packId };
  });

export const updatePackPrice = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    return { id: line(row.id, 80), price: line(row.price, 16) };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; floorCents: number } | ApiFail> => {
    const price = dollarsToCents(data.price);
    if (price == null || price < 100) return fail("Set a price of at least $1.");
    const sql = await getSql();
    const packs = await sql<{ id: string }>`
      select id from packs where id = ${data.id} and maker_id = ${context.userId} and status = 'open'
    `;
    if (!packs[0]) return fail("Only an open pack you listed can change price.");
    const cards = await sql<{ listed: number }>`
      select coalesce(sum(value_cents), 0)::int as listed from pack_cards where pack_id = ${data.id}
    `;
    const listed = n(cards[0]?.listed);
    const value = packValueCheck(listed, price);
    if (!value.ok) {
      return fail(
        `Listed values ${money(listed)} are ${value.percent}% of the pack price. You need at least ${Math.round(PACK_MIN_VALUE_RATIO * 100)}% (${money(value.floorCents)}).`,
      );
    }
    await sql`update packs set price_cents = ${price} where id = ${data.id} and maker_id = ${context.userId} and status = 'open'`;
    return { ok: true, floorCents: listed };
  });

function counts(rows: { tier: string }[]) {
  return {
    chase: rows.filter((row) => row.tier === "chase").length,
    insert: rows.filter((row) => row.tier === "insert").length,
    base: rows.filter((row) => row.tier === "base").length,
  };
}

export const getFloor = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<FloorData> => {
    const sql = await getSql();
    const floorRows = await sql<{
      id: string;
      title: string;
      maker_name: string;
      ship_from: string;
      price_cents: number;
      status: string;
    }>`
      select id, title, maker_name, ship_from, price_cents, status
      from packs where status = 'open' and maker_id <> ${context.userId}
      order by created_at desc limit 40
    `;
    const mine = await sql<{
      id: string;
      title: string;
      maker_name: string;
      ship_from: string;
      price_cents: number;
      status: string;
    }>`
      select id, title, maker_name, ship_from, price_cents, status
      from packs where maker_id = ${context.userId}
      order by created_at desc limit 40
    `;
    const deals = await sql<{
      id: string;
      title: string;
      status: string;
      price_cents: number;
      buyer_id: string;
      seller_name: string;
      buyer_name: string;
    }>`
      select o.id, p.title, o.status, o.price_cents, o.buyer_id, o.seller_name, o.buyer_name
      from pack_orders o
      join packs p on p.id = o.pack_id
      where (o.buyer_id = ${context.userId} or o.seller_id = ${context.userId}) and o.status <> 'cancelled'
      order by o.created_at desc limit 40
    `;
    async function shape(row: (typeof floorRows)[number], orderStatus: string | null, reveal: boolean): Promise<FloorPack> {
      const counted = await sql<{ n: number; listed: number }>`
        select count(*)::int as n, coalesce(sum(value_cents), 0)::int as listed from pack_cards where pack_id = ${row.id}
      `;
      const mix = reveal
        ? counts(await sql<{ tier: string }>`select tier from pack_cards where pack_id = ${row.id}`)
        : { chase: 0, insert: 0, base: 0 };
      return {
        id: row.id,
        title: row.title,
        makerName: row.maker_name,
        shipFrom: row.ship_from,
        priceCents: n(row.price_cents),
        status: row.status,
        orderStatus,
        cardCount: n(counted[0]?.n),
        floorCents: n(counted[0]?.listed),
        ...mix,
      };
    }
    const orderByPack = new Map<string, string>();
    const live = await sql<{ pack_id: string; status: string }>`
      select pack_id, status from pack_orders
      where seller_id = ${context.userId} and status <> 'cancelled'
    `;
    for (const row of live) orderByPack.set(row.pack_id, row.status);
    return {
      floor: await Promise.all(floorRows.map((row) => shape(row, null, false))),
      listings: await Promise.all(mine.map((row) => shape(row, orderByPack.get(row.id) ?? null, true))),
      deals: deals.map((deal) => ({
        id: deal.id,
        title: deal.title,
        status: deal.status,
        priceCents: n(deal.price_cents),
        role: deal.buyer_id === context.userId ? "buyer" : "seller",
        who: deal.buyer_id === context.userId ? deal.seller_name : deal.buyer_name,
      })),
    };
  });

export const getPack = createServerFn({ method: "POST" })
  .validator((input: unknown) => line(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; pack: PackDetail } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      maker_id: string;
      maker_name: string;
      title: string;
      blurb: string;
      price_cents: number;
      ship_from: string;
      ship_note: string;
      pay_note: string;
      status: string;
    }>`
      select id, maker_id, maker_name, title, blurb, price_cents, ship_from, ship_note, pay_note, status
      from packs where id = ${id}
    `;
    const pack = rows[0];
    if (!pack) return fail("That pack is gone.");
    const cards = await sql<CardRow & { windowed: boolean }>`
      select c.id, c.title, c.player, c.year, c.set_name, c.card_number, c.parallel, c.tier, c.value_cents, c.windowed, v.image
      from pack_cards c
      left join vault_cards v on v.id = c.vault_card_id
      where c.pack_id = ${id}
      order by c.sort_order
    `;
    const order = await sql<{ id: string; buyer_id: string }>`
      select id, buyer_id from pack_orders where pack_id = ${id} and status <> 'cancelled' limit 1
    `;
    const maker = pack.maker_id === context.userId;
    const buyer = order[0]?.buyer_id === context.userId;
    const windowRow = cards.find((card) => card.windowed) ?? null;
    const mix = counts(cards);
    const full = {
      id: pack.id,
      title: pack.title,
      blurb: pack.blurb,
      priceCents: n(pack.price_cents),
      makerName: pack.maker_name,
      shipFrom: pack.ship_from,
      shipNote: pack.ship_note,
      payNote: pack.pay_note,
      status: pack.status,
      cardCount: cards.length,
      ...mix,
      window: windowRow ? toRip(windowRow) : null,
      role: maker ? ("maker" as const) : buyer ? ("buyer" as const) : ("visitor" as const),
      orderId: order[0]?.id ?? null,
      bookCents: cards.reduce((sum, card) => sum + n(card.value_cents), 0),
      floorCents: cards.reduce((sum, card) => sum + n(card.value_cents), 0),
      cards: cards.map((card) => ({
        id: card.id,
        title: card.title,
        tier: asTier(card.tier),
        windowed: flag(card.windowed),
        valueCents: n(card.value_cents),
      })),
    };
    return { ok: true, pack: maker ? full : redactPackForBuyer(full) };
  });

export const pullPack = createServerFn({ method: "POST" })
  .validator((input: unknown) => line(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update packs set status = 'cancelled'
      where id = ${id} and maker_id = ${context.userId} and status = 'open'
      returning id
    `;
    if (!rows[0]) return fail("Only an open pack you listed can be pulled.");
    await sql`delete from card_locks where ref_id = ${id} and reason = 'pack'`;
    return { ok: true };
  });

function parseCommit(input: unknown) {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return { id: line(row.id, 80), buyerName: line(row.buyerName, 40) };
}

export const commitPack = createServerFn({ method: "POST" })
  .validator(parseCommit)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; orderId: string } | ApiFail> => {
    if (!data.id) return fail("Missing pack.");
    const sql = await getSql();
    const packs = await sql<{
      id: string;
      maker_id: string;
      maker_name: string;
      price_cents: number;
      status: string;
    }>`
      select id, maker_id, maker_name, price_cents, status from packs where id = ${data.id}
    `;
    const pack = packs[0];
    if (!pack || pack.status !== "open") return fail("That pack is not for sale.");
    if (pack.maker_id === context.userId) return fail("You can’t buy your own pack.");
    const name = data.buyerName || "Collector";
    const orderId = crypto.randomUUID();
    const held = await sql<{ id: string }>`
      update packs set status = 'held' where id = ${pack.id} and status = 'open' returning id
    `;
    if (!held[0]) return fail("Someone else just took it.");
    await sql`
      insert into pack_orders (id, pack_id, buyer_id, seller_id, buyer_name, seller_name, price_cents, status)
      values (${orderId}, ${pack.id}, ${context.userId}, ${pack.maker_id}, ${name}, ${pack.maker_name}, ${n(pack.price_cents)}, 'committed')
    `;
    return { ok: true, orderId };
  });

async function loadOrder(sql: Sql, id: string, userId: string) {
  const rows = await sql<{
    id: string;
    pack_id: string;
    buyer_id: string;
    seller_id: string;
    buyer_name: string;
    seller_name: string;
    price_cents: number;
    status: string;
    carrier: string;
    tracking: string;
    ship_update: string;
    refund_cents: number | null;
    house_cents: number | null;
    refund_sent: boolean;
    house_paid: boolean;
    stripe_payment: string | null;
    stripe_transfer: string | null;
    transfer_error: string;
    title: string;
    ship_from: string;
    ship_note: string;
    pay_note: string;
  }>`
    select o.id, o.pack_id, o.buyer_id, o.seller_id, o.buyer_name, o.seller_name, o.price_cents,
           o.status, o.carrier, o.tracking, o.ship_update, o.refund_cents, o.house_cents,
           o.refund_sent, o.house_paid, o.stripe_payment, o.stripe_transfer, o.transfer_error, p.title, p.ship_from, p.ship_note, p.pay_note
    from pack_orders o
    join packs p on p.id = o.pack_id
    where o.id = ${id} and (o.buyer_id = ${userId} or o.seller_id = ${userId})
  `;
  const row = rows[0];
  if (!row) return null;
  return { row, role: row.buyer_id === userId ? ("buyer" as const) : ("seller" as const) };
}

export const getDeal = createServerFn({ method: "POST" })
  .validator((input: unknown) => line(input, 80))
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; deal: DealView } | ApiFail> => {
    const sql = await getSql();
    const loaded = await loadOrder(sql, id, context.userId);
    if (!loaded) return fail("That deal is not yours.");
    const { row, role } = loaded;
    const messages = await sql<{ id: string; sender_id: string; body: string }>`
      select id, sender_id, body from pack_messages where order_id = ${id} order by created_at
    `;
    const rippedRows = await sql<CardRow>`
      select r.id, r.vault_card_id, r.title, r.player, r.year, r.set_name, r.card_number, r.parallel, r.tier, r.value_cents, v.image
      from pack_rips r
      left join vault_cards v on v.id = r.vault_card_id
      where r.order_id = ${id}
      order by r.sort_order
    `;
    const sealed = await sql<CardRow>`
      select c.id, c.title, c.player, c.year, c.set_name, c.card_number, c.parallel, c.tier, c.value_cents
      from pack_cards c where c.pack_id = ${row.pack_id} order by c.sort_order
    `;
    const split = sellSplit(n(row.price_cents));
    const showRip = rippedRows.length > 0 && (role === "buyer" || row.status === "ripped" || row.status === "shipped" || row.status === "received" || row.status === "sellback");
    return {
      ok: true,
      deal: {
        id: row.id,
        title: row.title,
        status: row.status,
        priceCents: n(row.price_cents),
        role,
        buyerName: row.buyer_name,
        sellerName: row.seller_name,
        payNote: row.pay_note,
        shipFrom: row.ship_from,
        shipNote: row.ship_note,
        carrier: row.carrier,
        tracking: row.tracking,
        shipUpdate: row.ship_update,
        refundCents: row.refund_cents == null ? split.refundCents : n(row.refund_cents),
        houseCents: row.house_cents == null ? split.houseCents : n(row.house_cents),
        housePayout: await houseNote(sql),
        refundSent: flag(row.refund_sent),
        housePaid: flag(row.house_paid),
        cardPaid: Boolean(row.stripe_payment),
        transferError: row.transfer_error ?? "",
        ripped: showRip && role === "buyer" ? rippedRows.map(toRip) : role === "seller" && rippedRows.length ? rippedRows.map(toRip) : null,
        checklist: role === "seller" ? (rippedRows.length ? rippedRows : sealed).map(toRip) : null,
        messages: messages.map((message) => ({
          id: message.id,
          body: message.body,
          mine: message.sender_id === context.userId,
        })),
      },
    };
  });

function requireId(input: unknown) {
  const id = line(input, 80);
  if (id.length < 8) throw new Error("Missing deal.");
  return id;
}

export const markPaid = createServerFn({ method: "POST" })
  .validator(requireId)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    return fail("Stripe confirms payment. A seller cannot mark a deal paid.");
  });

export const cancelDeal = createServerFn({ method: "POST" })
  .validator(requireId)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ pack_id: string }>`
      update pack_orders set status = 'cancelled'
      where id = ${id} and status = 'committed' and (buyer_id = ${context.userId} or seller_id = ${context.userId})
      returning pack_id
    `;
    if (!rows[0]) return fail("This deal can only be cancelled before it is marked paid.");
    const held = await sql<{ wallet_cents: number; buyer_id: string }>`
      select wallet_cents, buyer_id from pack_orders where id = ${id}
    `;
    if (held[0] && Number(held[0].wallet_cents) > 0) {
      await restoreWallet(sql, held[0].buyer_id, Number(held[0].wallet_cents), id);
      await sql`update pack_orders set wallet_cents = 0 where id = ${id}`;
    }
    await sql`update packs set status = 'open' where id = ${rows[0].pack_id} and status = 'held'`;
    return { ok: true };
  });

export const ripDeal = createServerFn({ method: "POST" })
  .validator(requireId)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; cards: RipCard[] } | ApiFail> => {
    const sql = await getSql();
    const loaded = await loadOrder(sql, id, context.userId);
    if (!loaded || loaded.role !== "buyer") return fail("Only the buyer rips the pack.");
    if (loaded.row.status !== "paid") return fail("The seller has to mark it paid before you rip.");
    const existing = await sql<CardRow>`
      select r.id, r.title, r.player, r.year, r.set_name, r.card_number, r.parallel, r.tier, r.value_cents, v.image
      from pack_rips r left join vault_cards v on v.id = r.vault_card_id
      where r.order_id = ${id} order by r.sort_order
    `;
    if (existing.length) return { ok: true, cards: existing.map(toRip) };
    const sealed = await sql<CardRow & { scan_id: string; vault_card_id: string }>`
      select c.id, c.scan_id, c.vault_card_id, c.title, c.player, c.year, c.set_name, c.card_number,
             c.parallel, c.tier, c.value_cents, v.image
      from pack_cards c
      left join vault_cards v on v.id = c.vault_card_id
      where c.pack_id = ${loaded.row.pack_id}
      order by c.sort_order
    `;
    if (!sealed.length) return fail("This pack has no cards.");
    const order = shuffle(sealed);
    const cards: RipCard[] = [];
    for (let i = 0; i < order.length; i += 1) {
      const slot = order[i];
      const ripId = crypto.randomUUID();
      await sql`
        insert into pack_rips (
          id, order_id, vault_card_id, scan_id, title, player, year, set_name, card_number, parallel, tier, value_cents, sort_order
        ) values (
          ${ripId}, ${id}, ${slot.vault_card_id}, ${slot.scan_id}, ${slot.title}, ${text(slot.player)},
          ${text(slot.year)}, ${text(slot.set_name)}, ${text(slot.card_number)}, ${text(slot.parallel)},
          ${asTier(slot.tier)}, ${n(slot.value_cents)}, ${i}
        )
      `;
      await sql`
        update vault_cards
        set user_id = ${context.userId}, custody_user_id = ${loaded.row.seller_id}, updated_at = now()
        where id = ${slot.vault_card_id}
      `;
      cards.push(toRip({ ...slot, id: ripId }));
    }
    await sql`update pack_orders set status = 'ripped', choice_deadline = now() + (${PACK_CHOICE_DAYS} || ' days')::interval where id = ${id} and buyer_id = ${context.userId}`;
    await sql`update packs set status = 'ripped' where id = ${loaded.row.pack_id}`;
    return { ok: true, cards };
  });

function parseShip(input: unknown) {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return {
    orderId: line(row.orderId, 80),
    carrier: line(row.carrier, 40),
    tracking: line(row.tracking, 80),
    note: line(row.note, 180),
  };
}

export const markShipped = createServerFn({ method: "POST" })
  .validator(parseShip)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; transferError?: string } | ApiFail> => {
    if (data.carrier.length < 2) return fail("Name the carrier. You ship this, not RawVault.");
    if (data.tracking.length < 4) return fail("Add a tracking number.");
    const sql = await getSql();
    const rows = await sql<{ pack_id: string }>`
      update pack_orders
      set status = 'shipped', carrier = ${data.carrier}, tracking = ${data.tracking}, ship_update = ${data.note}
      where id = ${data.orderId} and seller_id = ${context.userId} and status in ('ship', 'ripped')
      returning pack_id
    `;
    if (!rows[0]) return fail("Ship it after the rip, and only if you are the seller.");
    const priced = await sql<{ price_cents: number; seller_id: string }>`
      select price_cents, seller_id from pack_orders where id = ${data.orderId}
    `;
    await sql`update packs set status = 'shipped' where id = ${rows[0].pack_id}`;
    await sql`
      update card_locks
      set reason = 'shipment', ref_id = ${data.orderId}, label = ${lockBadge("shipment")}
      where reason = 'pack' and ref_id = ${rows[0].pack_id}
    `;
    const transfer = await releasePackFunds(sql, data.orderId);
    if (priced[0]) {
      const share = shipPayout(n(priced[0].price_cents));
      await releaseEarning(sql, priced[0].seller_id, share.sellerCents, data.orderId, "Shipped with tracking");
      await settleShipFee(sql, data.orderId, share.platformCents);
      await releasePlatformFee(sql, data.orderId, "sale_fee");
    }
    return transfer.ok ? { ok: true } : { ok: true, transferError: transfer.error };
  });

export const markReceived = createServerFn({ method: "POST" })
  .validator(requireId)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ pack_id: string }>`
      update pack_orders set status = 'received'
      where id = ${id} and buyer_id = ${context.userId} and status = 'shipped'
      returning pack_id
    `;
    if (!rows[0]) return fail("Only the buyer can mark a shipped box received.");
    await sql`update packs set status = 'received' where id = ${rows[0].pack_id}`;
    const slots = await sql<{ vault_card_id: string }>`
      select vault_card_id from pack_rips where order_id = ${id} and vault_card_id is not null
    `;
    for (const slot of slots) {
      await sql`
        insert into ownership_events (id, vault_card_id, from_user_id, to_user_id, order_id, kind)
        select ${crypto.randomUUID()}, ${slot.vault_card_id}, user_id, ${context.userId}, ${id}, 'ship'
        from vault_cards where id = ${slot.vault_card_id}
      `;
      await sql`
        update vault_cards
        set user_id = ${context.userId}, notes = ${"Received from a pack."}, updated_at = now()
        where id = ${slot.vault_card_id}
      `;
    }
    await sql`delete from card_locks where ref_id = ${id} or ref_id = ${rows[0].pack_id}`;
    return { ok: true };
  });

function parseMessage(input: unknown) {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return { orderId: line(row.orderId, 80), body: line(row.body, 500) };
}

export const postDealMessage = createServerFn({ method: "POST" })
  .validator(parseMessage)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true } | ApiFail> => {
    if (data.body.length < 1) return fail("Write a message.");
    const sql = await getSql();
    const loaded = await loadOrder(sql, data.orderId, context.userId);
    if (!loaded) return fail("That deal is not yours.");
    await sql`
      insert into pack_messages (id, order_id, sender_id, body)
      values (${crypto.randomUUID()}, ${data.orderId}, ${context.userId}, ${data.body})
    `;
    return { ok: true };
  });

export const getHouse = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ payout: string; mine: boolean }> => {
    const sql = await getSql();
    const mine = await grantCreator(sql, context.userId);
    const rows = await sql<{ payout_note: string }>`
      select payout_note from house_desk where id = 'house' and owner_id = ${context.userId}
    `;
    return { payout: rows[0]?.payout_note || housePayoutLabel(), mine };
  });

function parseHouse(input: unknown) {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return line(row.payout, 180);
}

export const setHouse = createServerFn({ method: "POST" })
  .validator(parseHouse)
  .middleware([authMiddleware])
  .handler(async ({ context, data: payout }): Promise<{ ok: true } | ApiFail> => {
    if (payout.length < 4) return fail("Say where the payout goes.");
    const sql = await getSql();
    if (!(await isVerifiedCreator(sql, context.userId))) return fail("Only the verified Creator can change the payout note.");
    const rows = await sql<{ id: string }>`
      update house_desk
      set payout_note = ${payout}, updated_at = now()
      where id = 'house' and owner_id = ${context.userId}
      returning id
    `;
    if (!rows[0]) return fail("Only the verified Creator can change the payout note.");
    return { ok: true };
  });

export const sellBack = createServerFn({ method: "POST" })
  .validator(requireId)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const loaded = await loadOrder(sql, id, context.userId);
    if (!loaded || loaded.role !== "buyer") return fail("Only the buyer can sell the stack back.");
    if (loaded.row.status !== "ripped") return fail("Sell-back is only open after the rip, and only before the seller ships.");
    const slots = await sql<{ vault_card_id: string | null; scan_id: string | null; owner: string | null }>`
      select r.vault_card_id, r.scan_id, v.user_id as owner
      from pack_rips r
      left join vault_cards v on v.id = r.vault_card_id
      where r.order_id = ${id}
    `;
    if (!slots.length) return fail("Nothing to return.");
    for (const slot of slots) {
      if (!slot.vault_card_id || (slot.owner !== context.userId && slot.owner !== loaded.row.seller_id)) {
        return fail("Return for credit needs every card still unsold.");
      }
    }
    const split = sellSplit(n(loaded.row.price_cents));
    await voidPendingEarning(sql, loaded.row.seller_id, id);
    await creditWallet(sql, context.userId, split.refundCents, "return", id, "Return cards, 80% of the pack price");
    await creditWallet(sql, loaded.row.seller_id, split.sellerCents, "earning", id, "Pack return, 10%");
    for (const slot of slots) {
      const note = `Returned from “${loaded.row.title}”. Back with the seller.`;
      await sql`
        update vault_cards
        set user_id = ${loaded.row.seller_id}, custody_user_id = null, scan_id = ${slot.scan_id}, notes = ${note}, updated_at = now()
        where id = ${slot.vault_card_id}
      `;
    }
    const updated = await sql<{ id: string }>`
      update pack_orders
      set status = 'returned', refund_cents = ${split.refundCents}, house_cents = ${split.houseCents}, seller_cents = ${split.sellerCents},
          house_paid = true, refund_sent = true
      where id = ${id} and buyer_id = ${context.userId} and status = 'ripped'
      returning id
    `;
    if (!updated[0]) return fail("This deal already moved.");
    await sql`update packs set status = 'returned' where id = ${loaded.row.pack_id}`;
    await sql`delete from card_locks where ref_id = ${loaded.row.pack_id} and reason = 'pack'`;
    await voidPlatformFee(sql, id, "ship_fee");
    await recordReturnFee(sql, id, split.houseCents);
    const body = `Return cards. ${money(split.refundCents)} (80%) is in the buyer's wallet. Seller earnings ${money(split.sellerCents)} (10%). Platform ${money(split.houseCents)} (10%). Cards are back with the seller.`;
    await sql`
      insert into pack_messages (id, order_id, sender_id, body)
      values (${crypto.randomUUID()}, ${id}, ${context.userId}, ${line(body, 500)})
    `;
    return { ok: true };
  });

export const settleSellback = createServerFn({ method: "POST" })
  .validator(requireId)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update pack_orders
      set refund_sent = true, house_paid = true
      where id = ${id} and seller_id = ${context.userId} and status = 'sellback'
      returning id
    `;
    if (!rows[0]) return fail("Only the seller can mark a sell-back paid.");
    await sql`
      update house_payments set status = 'sent'
      where ref_id = ${id} and user_id = ${context.userId} and kind = 'house_cut'
    `;
    return { ok: true };
  });
