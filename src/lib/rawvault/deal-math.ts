/** Pack and single-card sale rules. Pure functions, no database. */

export const PACK_MIN_CARDS = 3;
export const PACK_MAX_CARDS = 7;
export const PACK_MIN_VALUE_RATIO = 0.4;
export const PACK_RETURN_BUYER_CREDIT = 0.8;
export const PACK_RETURN_SELLER = 0.1;
export const PACK_RETURN_PLATFORM = 0.1;
export const PACK_SHIP_PLATFORM_FEE = 0.1;
export const SINGLE_SALE_PLATFORM_FEE = 0.1;
export const PACK_CHOICE_DAYS = 3;
export const PACK_SHIP_DAYS = 7;
export const CARD_SHIP_DAYS = 7;

export type PackOrderStatus =
  | "committed"
  | "paid"
  | "ripped"
  | "ship"
  | "shipped"
  | "delivered"
  | "returned"
  | "disputed"
  | "refunded"
  | "cancelled";

export type PackOrderEvent =
  | "pay"
  | "cancel"
  | "rip"
  | "choose_ship"
  | "return_credit"
  | "deadline_ship"
  | "mark_shipped"
  | "confirm_delivery"
  | "dispute"
  | "refund";

export function packSizeError(count: number): string | null {
  if (!Number.isInteger(count) || count < PACK_MIN_CARDS || count > PACK_MAX_CARDS) {
    return `A pack holds ${PACK_MIN_CARDS} to ${PACK_MAX_CARDS} cards.`;
  }
  return null;
}

/** Sourced average only. Missing comps count as zero. */
export function sourcedCardCents(marketSource: string | null | undefined, rawCents: number | null | undefined): number {
  if (marketSource !== "sourced") return 0;
  const n = typeof rawCents === "number" ? rawCents : Number(rawCents);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

export type SaleFacts = {
  confirmed: boolean;
  confidence: "high" | "medium" | "low" | null;
  soldCount: number;
  topSoldCents: number;
  avgSoldCents: number;
};

export function listingBlock(card: SaleFacts, priceCents: number): string | null {
  if (!card.confirmed || card.confidence == null || card.confidence === "low") {
    return card.confidence === "low" ? "Low-confidence matches can't be listed." : "Confirm a catalog match before listing.";
  }
  if (card.soldCount < 1 || card.topSoldCents <= 0) return "Needs verified price to pack";
  if (Math.round(priceCents) > card.topSoldCents) return "Price is above the top sold raw price.";
  return null;
}

export type PackOffer = {
  confirmed: boolean;
  confidence: "high" | "medium" | "low" | null;
  soldCount: number;
  topSoldCents: number;
  listedCents: number;
};

export function packOfferBlock(cards: PackOffer[], packPriceCents: number): string | null {
  for (const card of cards) {
    if (!card.confirmed || card.confidence == null || card.confidence === "low") {
      return card.confidence === "low" ? "Low-confidence matches can't be listed." : "Confirm a catalog match before listing.";
    }
    if (card.soldCount < 1 || card.topSoldCents <= 0) return "Needs verified price to pack";
    if (card.listedCents <= 0) return "Set a listed value for each card.";
    if (card.listedCents > card.topSoldCents) return "Listed value is above the top sold raw price.";
  }
  const listed = cards.reduce((sum, card) => sum + card.listedCents, 0);
  if (!packValueCheck(listed, packPriceCents).ok) return "Listed card values are under 40% of the pack price.";
  return null;
}

export function listedSum(cents: number[]): number {
  return cents.reduce((sum, value) => sum + Math.max(0, Math.round(value)), 0);
}

export function packValueFloor(priceCents: number): number {
  const price = Math.max(0, Math.round(priceCents));
  return Math.ceil(price * PACK_MIN_VALUE_RATIO);
}

export function packValueCheck(sourcedSumCents: number, priceCents: number): {
  ok: boolean;
  floorCents: number;
  ratio: number;
  percent: number;
} {
  const sum = Math.max(0, Math.round(sourcedSumCents));
  const price = Math.max(0, Math.round(priceCents));
  const floorCents = packValueFloor(price);
  const ratio = price > 0 ? sum / price : 0;
  return {
    ok: price > 0 && sum >= floorCents,
    floorCents,
    ratio,
    percent: Math.round(ratio * 100),
  };
}

function share(priceCents: number, ratio: number): number {
  return Math.round(Math.max(0, priceCents) * ratio);
}

export function returnCreditSplit(priceCents: number): { creditCents: number; sellerCents: number; platformCents: number } {
  const price = Math.max(0, Math.round(priceCents));
  const creditCents = share(price, PACK_RETURN_BUYER_CREDIT);
  const sellerCents = share(price, PACK_RETURN_SELLER);
  const platformCents = Math.max(0, price - creditCents - sellerCents);
  return { creditCents, sellerCents, platformCents };
}

export function cardPackShare(packPriceCents: number, listedCents: number, listedTotal: number): number {
  if (listedTotal <= 0) return 0;
  return Math.round((Math.max(0, packPriceCents) * Math.max(0, listedCents)) / listedTotal);
}

export function shipPayout(priceCents: number, fee = PACK_SHIP_PLATFORM_FEE): { sellerCents: number; platformCents: number } {
  const price = Math.max(0, Math.round(priceCents));
  const platformCents = share(price, fee);
  return { sellerCents: Math.max(0, price - platformCents), platformCents };
}

export function cardSalePayout(priceCents: number): { sellerCents: number; platformCents: number } {
  return shipPayout(priceCents, SINGLE_SALE_PLATFORM_FEE);
}

export function lockBadge(reason: "pack" | "listing" | "shipment", name = ""): string {
  if (reason === "pack") return `In pack: ${name.trim() || "pack"}`;
  if (reason === "listing") return "Listed for sale";
  return "Awaiting shipment";
}

export function lockHref(reason: "pack" | "listing" | "shipment", refId: string): string {
  if (reason === "pack") return `/packs/${refId}`;
  if (reason === "listing") return `/listings/${refId}`;
  return `/orders/${refId}`;
}

export function visibleLock<T>(ownerId: string, viewerId: string, lock: T | null): T | null {
  if (!ownerId || ownerId !== viewerId) return null;
  return lock;
}

export type HiddenPack = {
  cards: { id: string; image?: string | null }[] | null;
  window: { image?: string | null; title?: string } | null;
  bookCents: number | null;
  chase: number;
  insert: number;
  base: number;
};

/** Buyers get the count and the floor. Card ids, images, and the mix stay off the wire. */
export function redactPackForBuyer<T extends HiddenPack>(pack: T): T {
  return {
    ...pack,
    cards: null,
    window: null,
    bookCents: null,
    chase: 0,
    insert: 0,
    base: 0,
  };
}

export function lockConflict(existing: { reason: string } | null): string | null {
  if (!existing) return null;
  if (existing.reason === "pack") return "That card is sealed in a pack.";
  if (existing.reason === "listing") return "That card is listed for sale.";
  return "That card is locked.";
}

const NEXT: Record<PackOrderStatus, Partial<Record<PackOrderEvent, PackOrderStatus>>> = {
  committed: { pay: "paid", cancel: "cancelled" },
  paid: { rip: "ripped", cancel: "cancelled" },
  ripped: { choose_ship: "ship", return_credit: "returned", deadline_ship: "ship" },
  ship: { mark_shipped: "shipped", dispute: "disputed" },
  shipped: { confirm_delivery: "delivered" },
  delivered: {},
  returned: {},
  disputed: { refund: "refunded" },
  refunded: {},
  cancelled: {},
};

export function transition(
  status: PackOrderStatus,
  event: PackOrderEvent,
): { ok: true; status: PackOrderStatus } | { ok: false; error: string } {
  const next = NEXT[status]?.[event];
  if (!next) return { ok: false, error: `Cannot ${event} from ${status}.` };
  return { ok: true, status: next };
}
