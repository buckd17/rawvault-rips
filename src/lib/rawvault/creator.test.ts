import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { creatorMatch } from "./creator-match.ts";
import { whopAmountCents } from "./whop-amount.ts";

describe("creator match", () => {
  it("refuses an unverified signup that merely uses the creator address", () => {
    assert.equal(creatorMatch("owner@example.com", false, "owner@example.com"), false);
    assert.equal(creatorMatch("owner@example.com", "f", "owner@example.com"), false);
  });

  it("refuses a verified account with a different email", () => {
    assert.equal(creatorMatch("other@example.com", true, "owner@example.com"), false);
  });

  it("grants only the verified matching email", () => {
    assert.equal(creatorMatch("Owner@Example.com", true, "owner@example.com"), true);
    assert.equal(creatorMatch("owner@example.com", "t", " owner@example.com "), true);
  });

  it("grants nobody when CREATOR_EMAIL is empty", () => {
    assert.equal(creatorMatch("owner@example.com", true, ""), false);
    assert.equal(creatorMatch("owner@example.com", true, undefined), false);
  });
});

describe("whop subscription amount", () => {
  it("reads integer payment amounts as cents", () => {
    assert.equal(whopAmountCents({ payment: { amount: 900 } }), 900);
  });

  it("reads a dollar renewal price as cents", () => {
    assert.equal(whopAmountCents({ plan: { renewal_price: 9 } }), 900);
    assert.equal(whopAmountCents({ plan: { renewal_price: 9.5 } }), 950);
  });
});
