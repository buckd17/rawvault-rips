import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SINGLE_SALE_PLATFORM_FEE,
  PACK_RETURN_BUYER_CREDIT,
  PACK_RETURN_PLATFORM,
  PACK_RETURN_SELLER,
  PACK_MAX_CARDS,
  PACK_MIN_CARDS,
  PACK_MIN_VALUE_RATIO,
  PACK_SHIP_PLATFORM_FEE,
  cardSalePayout,
  returnCreditSplit,
  listingBlock,
  lockConflict,
  packOfferBlock,
  packSizeError,
  packValueCheck,
  redactPackForBuyer,
  shipPayout,
  sourcedCardCents,
  transition,
  visibleLock,
  listedSum,
} from "./deal-math.ts";
import type { PackOrderStatus, SaleFacts } from "./deal-math.ts";

describe("pack size", () => {
  it("accepts 3 through 7 cards", () => {
    for (let n = PACK_MIN_CARDS; n <= PACK_MAX_CARDS; n += 1) assert.equal(packSizeError(n), null);
  });

  it("rejects fewer than 3 and more than 7", () => {
    assert.match(packSizeError(2) ?? "", /3 to 7/);
    assert.match(packSizeError(8) ?? "", /3 to 7/);
    assert.ok(packSizeError(0));
  });
});

describe("hidden pack contents", () => {
  it("drops card ids, images, and the mix for anyone who is not the seller", () => {
    const pack = {
      title: "Friday box",
      priceCents: 10000,
      cardCount: 4,
      makerName: "Devon",
      floorCents: 4000,
      cards: [{ id: "card_secret", image: "data:image/jpeg;base64,abc" }],
      window: { title: "T206 Wagner", image: "https://cdn.example/wagner.jpg" },
      bookCents: 9000,
      chase: 1,
      insert: 1,
      base: 2,
    };
    const pub = redactPackForBuyer(pack);
    const wire = JSON.stringify(pub);
    assert.equal(pub.cards, null);
    assert.equal(pub.window, null);
    assert.equal(pub.bookCents, null);
    assert.equal(pub.chase, 0);
    assert.equal(pub.cardCount, 4);
    assert.equal(pub.floorCents, 4000);
    assert.equal(wire.includes("card_secret"), false);
    assert.equal(wire.includes("data:image"), false);
    assert.equal(wire.includes("wagner"), false);
  });

  it("shows a lock only to the owner of that vault", () => {
    const lock = { reason: "pack" as const, label: "In pack: Friday box", refId: "pack_1" };
    assert.deepEqual(visibleLock("seller", "seller", lock), lock);
    assert.equal(visibleLock("seller", "buyer", lock), null);
    assert.equal(visibleLock("seller", "", lock), null);
  });
});

describe("card locks", () => {
  it("blocks a card that is already in a pack or on sale", () => {
    assert.equal(lockConflict(null), null);
    assert.match(lockConflict({ reason: "pack" }) ?? "", /pack/);
    assert.match(lockConflict({ reason: "listing" }) ?? "", /sale/);
  });
});

describe("sold price caps", () => {
  const verified: SaleFacts = {
    confirmed: true,
    confidence: "high",
    soldCount: 4,
    topSoldCents: 5000,
    avgSoldCents: 3000,
  };

  it("rejects an unverified card and a price above the top sold raw price", () => {
    const unverified: SaleFacts = { confirmed: true, confidence: "high", soldCount: 0, topSoldCents: 0, avgSoldCents: 0 };
    assert.equal(listingBlock(unverified, 100), "Needs verified price to pack");
    assert.equal(listingBlock({ ...unverified, confirmed: false, confidence: null }, 100), "Confirm a catalog match before listing.");
    assert.equal(listingBlock(verified, 5001), "Price is above the top sold raw price.");
    assert.equal(listingBlock(verified, 5000), null);
    assert.equal(listingBlock({ ...verified, confidence: "low" }, 100), "Low-confidence matches can't be listed.");
  });

  it("lets the seller price a pack freely when listed values clear 40% and each stays under its top sold", () => {
    const cards = [
      { confirmed: true, confidence: "high" as const, soldCount: 4, topSoldCents: 5000, listedCents: 2000 },
      { confirmed: true, confidence: "high" as const, soldCount: 3, topSoldCents: 2000, listedCents: 2000 },
    ];
    assert.equal(packOfferBlock(cards, 10000), null);
    assert.equal(packOfferBlock(cards, 10001), "Listed card values are under 40% of the pack price.");
    assert.equal(
      packOfferBlock([{ ...cards[0], listedCents: 5001 }], 100),
      "Listed value is above the top sold raw price.",
    );
    assert.equal(
      packOfferBlock([{ ...cards[0], soldCount: 0, topSoldCents: 0, listedCents: 100 }], 100),
      "Needs verified price to pack",
    );
    assert.equal(listedSum([2000, 2000]), 4000);
  });
});

describe("40% value floor", () => {
  it("uses sourced averages and treats an unsourced card as zero", () => {
    assert.equal(sourcedCardCents("sourced", 2500), 2500);
    assert.equal(sourcedCardCents("model", 900000), 0);
    assert.equal(sourcedCardCents(null, 4000), 0);
    assert.equal(sourcedCardCents("sourced", 0), 0);
  });

  it("requires the sourced sum to be at least 40% of the price", () => {
    assert.equal(PACK_MIN_VALUE_RATIO, 0.4);
    const ok = packValueCheck(4000, 10000);
    assert.equal(ok.ok, true);
    assert.equal(ok.floorCents, 4000);
    assert.equal(ok.percent, 40);
    const short = packValueCheck(3999, 10000);
    assert.equal(short.ok, false);
    assert.equal(short.floorCents, 4000);
  });

  it("rounds the floor up so a partial cent still has to clear 40%", () => {
    const check = packValueCheck(0, 1001);
    assert.equal(check.floorCents, 401);
    assert.equal(check.ok, false);
  });
});

describe("splits", () => {
  it("returns 80% as credit, 10% to the seller, and 10% to the platform", () => {
    assert.equal(PACK_RETURN_BUYER_CREDIT + PACK_RETURN_SELLER + PACK_RETURN_PLATFORM, 1);
    const split = returnCreditSplit(10000);
    assert.deepEqual(split, { creditCents: 8000, sellerCents: 1000, platformCents: 1000 });
    assert.equal(split.creditCents + split.sellerCents + split.platformCents, 10000);
  });

  it("pays the seller 90% on a ship and on a single-card sale", () => {
    assert.equal(PACK_SHIP_PLATFORM_FEE, 0.1);
    assert.equal(SINGLE_SALE_PLATFORM_FEE, 0.1);
    assert.deepEqual(shipPayout(5000), { sellerCents: 4500, platformCents: 500 });
    assert.deepEqual(cardSalePayout(2500), { sellerCents: 2250, platformCents: 250 });
  });
});

describe("pack order transitions", () => {
  it("walks pay, rip, ship, and delivery", () => {
    let status: PackOrderStatus = "committed";
    for (const event of ["pay", "rip", "choose_ship", "mark_shipped", "confirm_delivery"] as const) {
      const next = transition(status, event);
      assert.equal(next.ok, true);
      if (next.ok) status = next.status;
    }
    assert.equal(status, "delivered");
  });

  it("defaults an unanswered rip to ship and allows cash-out only while ripped", () => {
    const deadline = transition("ripped", "deadline_ship");
    const credit = transition("ripped", "return_credit");
    const late = transition("ship", "return_credit");
    assert.equal(deadline.ok && deadline.status, "ship");
    assert.equal(credit.ok && credit.status, "returned");
    assert.equal(late.ok, false);
  });

  it("lets a missed ship deadline move to a dispute and then a refund", () => {
    const disputed = transition("ship", "dispute");
    const refunded = disputed.ok ? transition(disputed.status, "refund") : disputed;
    assert.equal(disputed.ok && disputed.status, "disputed");
    assert.equal(refunded.ok && "status" in refunded && refunded.status, "refunded");
    assert.equal(transition("paid", "dispute").ok, false);
  });

  it("does not let the seller mark a deal paid", () => {
    const paid = transition("committed", "pay");
    assert.equal(paid.ok && paid.status, "paid");
    assert.equal(transition("committed", "mark_shipped").ok, false);
  });
});
