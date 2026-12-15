import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHECKOUT_TTL_SECONDS, checkoutExpiresAt } from "./checkout-hold.ts";

describe("checkout expiry", () => {
  it("stays inside Stripe's 30 minute to 24 hour window", () => {
    const now = Date.parse("2026-06-01T00:00:00Z");
    const expires = checkoutExpiresAt(now);
    const delta = expires - Math.floor(now / 1000);
    assert.equal(delta, CHECKOUT_TTL_SECONDS);
    assert.ok(delta >= 30 * 60);
    assert.ok(delta <= 24 * 60 * 60);
  });
});
